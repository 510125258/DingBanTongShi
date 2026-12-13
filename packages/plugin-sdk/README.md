# @dingbantongshi/plugin-sdk

Developer SDK for DingBanTongShi plugin actions. It re-exports the plugin
contract and adds typed helpers for defining actions, plugins, manifests and
reading action input.

## Install in a plugin project

The package is currently a private workspace package; when the public repository
is split it will be published together with `@dingbantongshi/plugin-contract`.

```bash
pnpm add @dingbantongshi/plugin-sdk
```

## Define a plugin

```ts
import { defineAction, definePlugin, inputString } from '@dingbantongshi/plugin-sdk';

export default definePlugin({
  greet: defineAction<{ name?: string }>(({ input, variables, log }) => {
    const name = inputString(input, 'name') ?? 'World';
    log('Greeting', name);
    return { message: `Hello, ${name}!`, orderId: variables.orderId ?? null };
  }),
});
```

The module must export an `actions` object, either directly or as
`default.actions`.

## Custom designer node

```ts
import { defineNode, defineNodeField } from '@dingbantongshi/plugin-sdk';

const node = defineNode({
  id: 'greet',
  name: 'Hello Greet',
  icon: '👋',
  actionId: 'greet',
  fields: [
    defineNodeField({ key: 'name', label: 'Name', kind: 'text', required: true }),
  ],
  output: { name: 'helloResult', type: 'string' },
});
```

Add it to `plugin.manifest.json` under `nodes`. The desktop client shows the
node in the action palette with a dynamically rendered properties form and
compiles it to a `code.pluginAction` workflow node.

## Manifest

```json
{
  "schemaVersion": 1,
  "id": "dingbantongshi.example.hello",
  "name": "Hello Plugin",
  "version": "1.0.0",
  "entry": "dist/index.mjs",
  "permissions": ["workspace:read"]
}
```

Use `defineManifest` for type checking and `validatePluginManifest` for runtime
validation.

## Input helpers

- `inputString(input, key, fallback?)`
- `requireString(input, key)`
- `inputNumber(input, key, fallback?)`
- `inputBoolean(input, key, fallback?)`

## Permissions

`workspace:read`, `workspace:write`, `network`, `clipboard`, `desktop`, `mobile`,
`process`, `secrets`.

`network`, `desktop`, `mobile`, `process` and `secrets` require the `trusted`
profile. See [docs/plugin-security.md](../../docs/plugin-security.md).
