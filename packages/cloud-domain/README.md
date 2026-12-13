# @dingbantongshi/cloud-domain

顶班同事 云端领域模型与签名工具（M5）。

## 能力

- 角色与权限：platform_admin、owner、admin、member、consultant、viewer
- Ed25519 许可证 token 签发/验证
- 许可证 active / grace / expired 状态
- 内容包 canonical JSON、SHA256、Ed25519 签名与验证
- 租户断言和统一错误码

## 使用

```ts
import {
  generateSigningKeyPair,
  signLicense,
  verifyLicense,
  licenseState,
} from '@dingbantongshi/cloud-domain';

const keys = generateSigningKeyPair();
const token = signLicense(claims, keys.privateKeyPem);
const decoded = verifyLicense(token, keys.publicKeyPem);
const state = licenseState(decoded);
```

## 开发

```bash
pnpm --filter @dingbantongshi/cloud-domain test
pnpm --filter @dingbantongshi/cloud-domain typecheck
pnpm --filter @dingbantongshi/cloud-domain build
```
