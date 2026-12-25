# 参与开发

欢迎提 Issue 或 PR。提代码前确认下面几件事即可：

## 本地验证

```bash
npm install
npm run build:core
npm run test
npm run build:ui
npm run sync:platforms
npm run build:desktop
npm run build:linux
npm run build:sync
node scripts/smoke-test.mjs
```

## 几个约定

1. `packages/core` 保持纯 TypeScript + 标准 Web API（`crypto.subtle`、`URL`、`TextEncoder` 等），不要引入只支持 Node 或需要本地编译 C++ 的依赖，否则浏览器和移动端 WebView 跑不起来。
2. 涉及协议解析、内核编译或同步逻辑的改动，请在 `packages/core/tests/core.test.ts` 补上对应测试用例。
3. 提交信息简洁直白即可，如 `feat: support xxx`、`fix: handle empty sni`、`docs: update build steps`。
4. 不要把真实订阅链接、私钥、密码或 `data/` 目录提交进仓库。
