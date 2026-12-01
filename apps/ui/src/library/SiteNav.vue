<script setup lang="ts">
// 站点顶栏（原型 .site-nav）：我的作品 / 作品详情两页共用。
// 布局与文案照 docs/prototypes/scratch3/source.html 第 357-360 行；
// 探索/登录/加入 Tesslo 是纯云端功能，按产品约定置灰禁用（title 说明原因），
// 创建 → 新建作品，关于 → 打开关于弹层，品牌回到我的作品。
const emit = defineEmits<{
    home: [];
    create: [];
    about: [];
}>();
</script>

<template>
    <header class="site-nav">
        <button
            type="button"
            class="site-nav__brand"
            aria-label="回到我的作品"
            @click="emit('home')"
        >
            TESSLO
        </button>
        <nav>
            <button
                type="button"
                class="site-nav__link"
                disabled
                aria-disabled="true"
                title="需要云服务"
            >
                探索
            </button>
            <button
                type="button"
                class="site-nav__link"
                @click="emit('create')"
            >
                创建
            </button>
            <button
                type="button"
                class="site-nav__link"
                @click="emit('about')"
            >
                关于
            </button>
        </nav>
        <div class="site-nav__right">
            <button
                type="button"
                disabled
                aria-disabled="true"
                title="需要云服务"
            >
                登录
            </button>
            <button
                type="button"
                class="site-btn-primary"
                disabled
                aria-disabled="true"
                title="需要云服务"
            >
                加入 Tesslo
            </button>
        </div>
    </header>
</template>
