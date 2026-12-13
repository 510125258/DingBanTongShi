# Hello Plugin

Minimal plugin example using `@dingbantongshi/plugin-sdk`.

## Build

```bash
pnpm install
pnpm --filter @dingbantongshi/example-hello-plugin build
```

The bundle is written to `dist/index.mjs` and matches the manifest entry.

## Test

```bash
pnpm --filter @dingbantongshi/example-hello-plugin test
```

## Sign

Create a release key pair, keep the private key outside the plugin directory,
and sign the package:

```bash
node packages/plugin-loader/bin/plugin-tool.mjs sign ./examples/hello-plugin \
  --key ./signing-private.pem \
  --key-id example-release-2026
```

Add the matching public key to the desktop plugin settings, then install the
`examples/hello-plugin` directory. Signed installs are copied into the app data
directory and verified again.

## Use in a workflow

After installation, the plugin contributes a custom node named **Hello Greet**
in the action palette. It has one field, `Name`, and an output variable
`helloResult`.

You can also use the generic `code.pluginAction` node:

1. Select the installed `Hello Plugin` and the `greet` action.
2. Input parameters: `{"name":"Ada"}`.
3. Run the workflow; the result contains `message` and `orderId`.

## Security notes

- The example requests only `workspace:read`.
- Never commit `signing-private.pem`.
- Production plugins should sign every release and publish the public key.
- See [docs/plugin-security.md](../../docs/plugin-security.md).
