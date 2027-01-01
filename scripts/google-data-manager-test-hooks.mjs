// Lets node --test load the server-only Google Data Manager module.
import "./node-ts-extension-hooks.mjs";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return { url: "data:text/javascript,export%20%7B%7D;", shortCircuit: true };
    }
    if (specifier.startsWith("@/")) {
      const url = new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url);
      return { url: url.href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
