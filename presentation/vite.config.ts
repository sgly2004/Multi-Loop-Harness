import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const root = path.dirname(fileURLToPath(import.meta.url));

const reactNames = [
  "Activity", "Children", "Component", "Fragment", "Profiler", "PureComponent", "StrictMode", "Suspense",
  "ViewTransition", "act", "cache", "cloneElement", "createContext", "createElement", "createRef",
  "forwardRef", "isValidElement", "lazy", "memo", "startTransition", "use", "useActionState", "useCallback",
  "useContext", "useDebugValue", "useDeferredValue", "useEffect", "useEffectEvent", "useId", "useImperativeHandle",
  "useInsertionEffect", "useLayoutEffect", "useMemo", "useOptimistic", "useReducer", "useRef", "useState",
  "useSyncExternalStore", "useTransition", "version",
];

function hostReact(): Plugin {
  return {
    name: "mlh-host-react",
    enforce: "pre",
    resolveId(id) {
      if (id === "react" || id === "react/jsx-runtime" || id === "react/jsx-dev-runtime" || id === "react-dom" || id === "react-dom/client") {
        return "\0mlh:" + id;
      }
      return undefined;
    },
    load(id) {
      if (id === "\0mlh:react") {
        const named = reactNames.map(name => `export const ${name} = React.${name}`).join("\n");
        return `const React = window.__MLH_REQUIRE__("react")\nexport default React\n${named}\n`;
      }
      if (id === "\0mlh:react/jsx-runtime" || id === "\0mlh:react/jsx-dev-runtime") {
        return [
          'const runtime = window.__MLH_REQUIRE__("react/jsx-runtime")',
          "export const Fragment = runtime.Fragment",
          "export const jsx = runtime.jsx",
          "export const jsxs = runtime.jsxs",
          "export const jsxDEV = runtime.jsxDEV || runtime.jsx",
          "export default runtime",
        ].join("\n");
      }
      if (id === "\0mlh:react-dom" || id === "\0mlh:react-dom/client") {
        return [
          'const requireHost = window.__MLH_REQUIRE__',
          'const dom = requireHost("react-dom")',
          "let client = dom",
          'try { client = requireHost("react-dom/client") } catch (error) { client = dom }',
          "export const flushSync = dom.flushSync",
          "export const createPortal = dom.createPortal",
          "export const unstable_batchedUpdates = dom.unstable_batchedUpdates",
          "export const findDOMNode = dom.findDOMNode",
          "export const createRoot = client.createRoot || dom.createRoot",
          "export const hydrateRoot = client.hydrateRoot || dom.hydrateRoot",
          "export default dom",
        ].join("\n");
      }
      return undefined;
    },
  };
}

export default defineConfig(({ mode }) => {
  const client = mode === "mlh";
  return {
    plugins: [client ? hostReact() : null, react(), tailwindcss()].filter((plugin): plugin is Plugin => plugin !== null),
    resolve: {
      alias: {
        "@": path.resolve(root, "src"),
        "@collwe/shared": path.resolve(root, "../reference/collwe/packages/shared/src/index.ts"),
        lexical: path.resolve(root, "node_modules/lexical/Lexical.mjs"),
        zod: path.resolve(root, "node_modules/zod"),
        ...(client ? {
          "node:os": path.resolve(root, "src/host/node-os.ts"),
          "node:path": path.resolve(root, "src/host/node-path.ts"),
        } : {}),
      },
    },
    server: client ? undefined : {
      port: 5174,
      strictPort: true,
      proxy: {
        "/api": "http://127.0.0.1:3180",
      },
    },
    build: client ? {
      outDir: "dist-client",
      emptyOutDir: true,
      cssCodeSplit: false,
      lib: {
        entry: path.resolve(root, "src/client-mount.tsx"),
        formats: ["es"],
        fileName: () => "mount.js",
      },
      rollupOptions: {
        output: { inlineDynamicImports: true },
      },
    } : undefined,
  };
});
