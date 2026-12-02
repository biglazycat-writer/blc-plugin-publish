# 微信公众号发布（blc-plugin-publish）

**简体中文** | [English](README.en.md)

大懒猫写作的微信公众号发布插件，把 Markdown 排版成微信图文，并通过官方接口创建草稿或安排定时发表。

需要大懒猫写作 **0.4.5 及以上**（插件 API 1 修订 3）。公众号需完成微信认证，且出口 IP 在白名单内。

## 功能亮点

- **公众号主题**保留三套真正能拉开差别的排版（简洁正文 / 清绿分节 / 暖墨随笔，后两套的一级标题带 01 或 /// 的章节记号），正文标题统一为两级；
- **正文图文**可插入左右分栏和上下排列的图片文字组合，复制正文沿用预览中的排版。
- **封面工作台**支持工作区图片和微信素材，可分别设置横图与方图的裁剪区域。
- **发表计划**按本机设定时间提交草稿，支持查看处理状态和取消等待中的计划。
- **本地发布稿**：编辑内容自动保存到插件私有数据，不覆盖原文章；保存失败可重试；
- **返回原文章**：先保存发布稿，再跳回原文章；原文上下文不完整时不显示按钮。

## 使用

1. 在插件中心安装并启用本插件；
2. 打开「公众号账号设置」，填写 AppID / AppSecret，按需填写代理地址；
3. 点「检查微信 IP 白名单」，把提示的出口 IP 加入公众号后台的 IP 白名单；
4. 在编辑器执行「发布当前文章」，用源码上方的快捷排版条改 Markdown，在封面工作台选图和裁剪。
5. 在「发表设置」选择送入草稿箱，或设置时间并点「安排定时发表」。到「发表计划」查看进度。

## 开发

```bash
npm ci             # 安装依赖（SDK 以 vendor 工件锁定）
npm run typecheck  # 前后台两份 tsconfig 严格类型检查
npm run build      # tsc 编译后台 + vite 打包页面
npm test           # 后台集成测试（本地模拟微信服务器）+ UI 单元测试
```

- 工程独立于桌面端源码：排版代码、主题与测试都在本仓库维护；命令清单以 `package.json` 的 `biglazycat` 字段为准；
- `draft.create` 和 `publication.schedule` 会创建微信草稿。宿主到期调度 `publication.tick` 提交计划。
- 发布：更新 `package.json` 版本并补 `CHANGELOG.md` 段落，推送 `v*` 标签，GitHub Actions 自动构建、测试并创建 Release（附 `.tgz` 与 SHA-256）。

架构一览：

```
浏览器视图 (React + Vite)
   │  blc-plugin-sdk/browser  →  connect / commands.invoke
   ▼
后台插件进程 (Node ESM)：definePlugin 注册命令，凭据走系统凭据存储
   ▼
微信公众号官方 API (api.weixin.qq.com，可走 HTTP(S) 代理)
```

## 凭据与数据安全

- AppSecret 只写入宿主的系统凭据存储（Windows 为用户绑定的 DPAPI）；`account.json` 只存 AppID、代理地址与验证时间，不含明文密钥；
- 微信错误信息展示前脱敏密钥与 token；代理仅允许不含账号密码的 HTTP(S)，禁用重定向；
- 测试全部使用本地模拟微信服务器，不触真实账号。

## 已知限制

- 定时发表需要账号具备微信发布权限。应用恢复运行后会处理到期计划，实际发表时间由微信处理进度决定。
- 封面与正文图片走微信接口上传，受微信侧体积、格式与调用频次限制；
- 页面文案当前默认中文（i18n 已含中英资源）；构建目标 ES2022 / Chromium 109 / Safari 16.4，Windows amd64 完成实测。

## 参与贡献

见 [CONTRIBUTING.md](CONTRIBUTING.md)，变更记录见 [CHANGELOG.md](CHANGELOG.md)。

SDK 包 [blc-plugin-sdk](https://github.com/biglazycat-writer/blc-plugin-sdk) 为 MIT。本仓库其余部分的授权方式待维护者确认，请勿默认按开源许可证使用。

## 配置使用入口

在大懒猫写作的插件详情中，为插件声明的功能选择使用入口。功能数量、支持的位置与对应动作由本插件的 `contributes.features` 决定；用户可以多选、取消或恢复默认。开发声明见 SDK 的 [功能入口协议](https://github.com/biglazycat-writer/blc-plugin-sdk/blob/main/FEATURES.md)。
