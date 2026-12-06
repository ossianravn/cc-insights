import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import ts from 'typescript';

type ExportMap = Record<string, unknown>;

export function loadHook<T>(name: string): T {
  const loaded = new Map<string, ExportMap>();
  const root = resolve(import.meta.dirname, '..');
  // Match the engine's JSX factory so a local binding named h cannot silently break rendering.
  const createElement = (type: unknown, props: {key?:string}|null, ...children:unknown[]) =>
    ({type,key:props?.key,props:{...props,children:children.length===1?children[0]:children}});
  function load(path: string): ExportMap {
    const known = loaded.get(path);
    if (known) return known;
    const module = { exports: {} as ExportMap };
    loaded.set(path, module.exports);
    const js = ts.transpileModule(readFileSync(path, 'utf8'), {
      fileName: path,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,jsxFactory:'h' },
    }).outputText;
    const require = (specifier: string) => {
      if (!specifier.startsWith('.')) throw new Error(`Unexpected hook import ${specifier}`);
      const base = resolve(dirname(path), specifier);
      if (extname(base)) return load(base);
      const supported = [base + '.ts', base + '.tsx'].find(file => existsSync(file));
      if (!supported) throw new Error(`Hook fixture cannot find ${specifier}`);
      return load(supported);
    };
    new Function('require', 'module', 'exports','h', js)(require, module, module.exports,createElement);
    return module.exports;
  }
  return load(resolve(root, name)) as T;
}

export function sharedStore() {
  const entries = new Map<string, { value: unknown; version: number }>();
  return {
    entries,
    async get(key: string) {
      return entries.get(key) ?? { value: undefined, version: 0 };
    },
    async set(key: string, value: unknown, condition: { ifVersion: number }) {
      const version = entries.get(key)?.version ?? 0;
      if (condition.ifVersion !== version) return { isSet: false, version };
      entries.set(key, { value: structuredClone(value), version: version + 1 });
      return { isSet: true, version: version + 1 };
    },
    async delete(key: string, condition: { ifVersion: number }) {
      const version = entries.get(key)?.version ?? 0;
      if (condition.ifVersion !== version) return { isDeleted: false, version };
      entries.delete(key);
      return { isDeleted: true, version: 0 };
    },
  };
}
