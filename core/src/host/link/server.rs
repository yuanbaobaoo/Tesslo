//! 回环地址上的 WebSocket 服务（Scratch Link 协议）。

use super::*;

// ---------------------------------------------------------------------------
// WebSocket 服务：在回环地址上跑 Scratch Link 协议。
// ---------------------------------------------------------------------------

use std::io;
use std::net::{SocketAddr, TcpListener, ToSocketAddrs};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::{self, JoinHandle};

use tungstenite::Message;

/// 运行中的 Link 服务。
pub struct Server {
    /// 监听地址。
    addr: SocketAddr,
    /// 停止标记。
    stop: Arc<AtomicBool>,
    /// accept 线程。
    handle: Option<JoinHandle<()>>,
}

impl Server {
    /// 在 `addr` 上启动服务；每个连接用 `factory` 新建适配器。
    ///
    /// @param addr - 监听地址（测试可用端口 0）。
    /// @param factory - 适配器工厂。
    pub fn start<A, F>(addr: impl ToSocketAddrs, factory: F) -> io::Result<Self>
    where
        A: BleAdapter + Send + 'static,
        F: Fn() -> A + Send + Sync + 'static,
    {
        let listener = TcpListener::bind(addr)?;
        listener.set_nonblocking(true)?;
        let addr = listener.local_addr()?;
        let stop = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&stop);
        let factory = Arc::new(factory);
        let handle = thread::spawn(move || {
            while !flag.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((stream, _)) => {
                        let _ = stream.set_nonblocking(false);
                        let factory = Arc::clone(&factory);
                        thread::spawn(move || {
                            let _ = serve_connection(stream, factory());
                        });
                    }
                    Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(10));
                    }
                    Err(_) => break,
                }
            }
        });
        Ok(Self {
            addr,
            stop,
            handle: Some(handle),
        })
    }

    /// 监听地址。
    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    /// 停止服务（等待 accept 线程退出）。
    pub fn stop(mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

/// 处理单条 WebSocket 连接。
fn serve_connection<A: BleAdapter>(stream: std::net::TcpStream, adapter: A) -> Result<(), String> {
    let mut socket = tungstenite::accept(stream).map_err(|error| error.to_string())?;
    let mut session = Session::new(adapter);
    loop {
        match socket.read() {
            Ok(Message::Text(text)) => {
                let response = session.handle_text(text.as_str());
                let payload =
                    serde_json::to_string(&response).map_err(|error| error.to_string())?;
                socket
                    .send(Message::Text(payload))
                    .map_err(|error| error.to_string())?;
            }
            Ok(Message::Binary(bytes)) => {
                if let Ok(text) = std::str::from_utf8(&bytes) {
                    let response = session.handle_text(text);
                    let payload =
                        serde_json::to_string(&response).map_err(|error| error.to_string())?;
                    socket
                        .send(Message::Text(payload))
                        .map_err(|error| error.to_string())?;
                }
            }
            Ok(Message::Close(_)) | Err(_) => break,
            Ok(_) => {}
        }
    }
    Ok(())
}

#[cfg(test)]
mod server_tests {
    use super::*;

    #[test]
    fn websocket_round_trip() {
        let server = Server::start("127.0.0.1:0", FakeAdapter::default).expect("启动");
        let url = format!("ws://{}/scratch/ble", server.addr());
        let (mut socket, _) = tungstenite::connect(url).expect("连接");
        socket
            .send(Message::Text(
                r#"{"jsonrpc":"2.0","id":1,"method":"discover","params":{}}"#.into(),
            ))
            .expect("发送");
        let reply = socket.read().expect("接收");
        let text = reply.into_text().expect("文本");
        assert!(text.contains("Fake micro:bit"), "{text}");
        let _ = socket.close(None);
        server.stop();
    }
}
