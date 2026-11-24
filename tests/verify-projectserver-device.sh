#!/bin/zsh
# ProjectServer 真机验收：经 hdc fport 直打 127.0.0.1:20117（目录工作区协议）。
# 前提：应用已前台运行（aa start），fport 已建立：
#   hdc -t <serial> fport tcp:20117 tcp:20117
# 不覆盖需要真人点击系统选择器的端点（pick-dir / download / export-html / relink），
# 这些走 docs/device-testing.md 的人工清单。脚本自建自删，不触碰已有作品。
set -u
# 端口取自 Ports.ets 的 PROJECT_SERVER_PORT；可用环境变量覆盖（本地 mock 预演）
BASE=${PROJECTSERVER_BASE:-'http://127.0.0.1:20117'}
PASS=0; FAIL=0

check() {  # check <名称> <期待子串> <响应>
  local name="$1" want="$2" got="$3"
  if [[ "$got" == *"$want"* ]]; then
    PASS=$((PASS+1)); print "✔ $name"
  else
    FAIL=$((FAIL+1)); print "✖ $name（期待含 \"$want\"，实际：${got:0:200}）"
  fi
}

json() { # json <响应> <python 取值表达式，d 为信封> —— 无 jq 时用 python 兜底
  print "$1" | python3 -c "import json,sys; d=json.load(sys.stdin); print($2)" 2>/dev/null
}

post() {  # post/put <method> <路径> <json body>
  curl -s --max-time 15 -X "$1" "$BASE$2" -H 'Content-Type: application/json' -d "$3"
}

# 1. 列表
R=$(curl -s --max-time 8 "$BASE/projects")
check 'GET /projects' '"ok":true' "$R"

# 2. 新建（默认库位置）
R=$(post POST /projects '{"name":"真机验收A"}')
check 'POST /projects 新建' '真机验收A' "$R"
ID=$(json "$R" "d['data']['id']")
print "  → id=$ID"

# 3. 未保存的读 → E_DIR_MISSING（web 侧默认项目回落依据）
R=$(curl -s --max-time 8 "$BASE/projects/$ID")
check 'GET /projects/:id（未保存 → E_DIR_MISSING）' 'E_DIR_MISSING' "$R"

# 4. 保存目录工作区 bundle：{meta, project, assets}
# 最小合法 project.json（仅舞台，VM 可反序列化）
# projectId 故意写错：服务端须以注册表为准归一化
META="{\"formatVersion\":1,\"projectId\":\"not-the-registry-id\",\"name\":\"真机验收A\",\"createdAt\":\"2026-11-23T00:00:00Z\",\"updatedAt\":\"2026-11-23T00:00:00Z\",\"thumbnail\":null,\"settings\":{},\"fingerprint\":\"verify-fp-1\"}"
PROJECT='{"targets":[{"isStage":true,"name":"Stage","variables":{},"lists":{},"broadcasts":{},"blocks":{},"currentCostume":0,"costumes":[],"sounds":[],"volume":100,"tempo":60,"videoTransparency":50,"videoState":"onReport","textToSpeechLanguage":null}],"monitors":[],"extensions":[],"meta":{"semver":"3.0.0","vm":"0.1.0","agent":""}}'
BODY="{\"meta\":$META,\"project\":$PROJECT,\"assets\":[]}"
R=$(post PUT "/projects/$ID" "$BODY")
check 'PUT /projects/:id 保存 bundle' '"ok":true' "$R"

# 5. 读回：meta + project + assets
R=$(curl -s --max-time 8 "$BASE/projects/$ID")
check 'GET /projects/:id（已保存 → bundle）' '"project"' "$R"
check '工作区 projectId 以注册表为准' "\"projectId\":\"$ID\"" "$R"

# 6. 缺 meta/project → 拒绝
R=$(post PUT "/projects/$ID" '{}')
check 'PUT 缺 meta/project → 400' 'meta/project required' "$R"

# 7. 再保存一次 → 旧版转存快照
R=$(post PUT "/projects/$ID" "$BODY")
R=$(curl -s --max-time 8 "$BASE/projects/$ID/snapshots")
check 'GET /projects/:id/snapshots（保存后 ≥1）' 'savedAt' "$R"
SNAP=$(json "$R" "d['data'][0]['id']")

# 8. 读快照 + 回滚（回滚在客户端合成：读快照 → 再 PUT）
if [[ -n "$SNAP" ]]; then
  R=$(curl -s --max-time 8 "$BASE/projects/$ID/snapshots/$SNAP")
  check 'GET /projects/:id/snapshots/:snap（bundle）' '"kind":"bundle"' "$R"
  ROLLBACK=$(json "$R" "json.dumps({'meta': d['data']['meta'], 'project': d['data']['project'], 'assets': []})")
  if [[ -n "$ROLLBACK" ]]; then
    R=$(post PUT "/projects/$ID" "$ROLLBACK")
    check '回滚（快照内容 PUT 回工作区）' '"ok":true' "$R"
    R=$(curl -s --max-time 8 "$BASE/projects/$ID")
    check '回滚后工作区可读' '"project"' "$R"
  else
    print "✖ 快照内容解析失败，跳过回滚"; FAIL=$((FAIL+1))
  fi
else
  print "✖ 快照 id 缺失，跳过回滚"; FAIL=$((FAIL+1))
fi

# 9. 导入去重查询
R=$(post POST /projects/find "{\"projectId\":\"$ID\"}")
check 'POST /projects/find（按 projectId 命中）' '"found":true' "$R"
R=$(post POST /projects/find '{"fingerprint":"verify-fp-1"}')
check 'POST /projects/find（按指纹命中）' '"found":true' "$R"
R=$(post POST /projects/find '{}')
check 'POST /projects/find（缺参数 → 400）' 'projectId or fingerprint required' "$R"

# 10. 重命名 + 收藏
R=$(post PUT "/projects/$ID/meta" '{"name":"真机验收B","favorite":true}')
check 'PUT /projects/:id/meta 重命名+收藏' '真机验收B' "$R"
check '收藏生效' '"favorite":true' "$R"

# 11. 复制（副本落默认库位置，不复制快照）
R=$(post POST "/projects/$ID/duplicate" '{"newName":"真机验收B副本"}')
check 'POST /projects/:id/duplicate' '真机验收B副本' "$R"
DUP=$(json "$R" "d['data']['id']")
if [[ -n "$DUP" ]]; then
  R=$(curl -s --max-time 8 "$BASE/projects/$DUP")
  check '副本工作区可读' '"project"' "$R"
  R=$(curl -s --max-time 8 "$BASE/projects/$DUP/snapshots")
  check '副本不带快照历史' '"data":[]' "$R"
  R=$(curl -s --max-time 8 -X DELETE "$BASE/projects/$DUP?deleteDir=1")
  check 'DELETE 副本（连目录）' '"ok":true' "$R"
  R=$(curl -s --max-time 8 "$BASE/projects/$DUP")
  check '删除后读取 → E_DIR_MISSING（已注销）' 'E_DIR_MISSING' "$R"
else
  print "✖ 副本 id 缺失"; FAIL=$((FAIL+1))
fi

# 12. 清理：注销并删除验收目录
if [[ -n "$ID" ]]; then
  curl -s --max-time 8 -X DELETE "$BASE/projects/$ID?deleteDir=1" >/dev/null
fi

# 13. 路由守卫
R=$(curl -s --max-time 8 "$BASE/no-such-route")
check '404 路由' 'E_UNSUPPORTED' "$R"
R=$(curl -s --max-time 8 -X PATCH "$BASE/projects")
check '不允许的方法 → 405' 'not allowed' "$R"
R=$(curl -s --max-time 8 --path-as-is "$BASE/projects/..%2Fescape")
check '路径逃逸拦截' 'rejected' "$R"

print ""
print "结果：$PASS 通过 / $FAIL 失败"
exit $((FAIL > 0))
