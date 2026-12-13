import { defineAction, definePlugin, inputString } from '@dingbantongshi/plugin-sdk';

export default definePlugin({
  greet: defineAction<{ name?: string }>(({ input, variables, log }) => {
    const name = inputString(input, 'name') ?? 'World';
    log('Greeting', name);
    return {
      message: `Hello, ${name}!`,
      orderId: variables.orderId ?? null,
    };
  }),
});
