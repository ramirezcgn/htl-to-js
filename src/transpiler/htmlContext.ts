import type { WrapRaw } from './expr';

export interface HtmlContextInfo {
  /** Converted JS expression, e.g. `model?.richText`. */
  expr: string;
  /** HTL context of the expression: `html` or `unsafe`. */
  context: string;
  /** Where the expression sits: a text node or `data-sly-text`. */
  site: 'text' | 'data-sly-text';
  filename: string;
}

/** `true` = built-in `_htlRte`; a string = helper name; a function = anonymous helper. */
export type HtmlContextResult =
  boolean | string | ((value: any) => unknown) | null | undefined;

export type HtmlContextHook = (info: HtmlContextInfo) => HtmlContextResult;

export type RuntimeHelper = string | ((...args: any[]) => unknown);

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const RTE_NAME = '_htlRte';
const RTE_HELPER = String.raw`const _htlRte = (v) => { if (v == null || v === '') return v; const s = String(v); return /^\s*<(p|ul|ol|h[1-6]|div|table|blockquote)[\s>]/i.test(s) ? s : '<p>' + s + '</p>'; };`;

function toSource(name: string, helper: RuntimeHelper): string {
  const src = typeof helper === 'function' ? helper.toString() : helper;
  try {
    // Compile only: catches method shorthand, stray statements and syntax errors.
    if (typeof new Function(`return (${src});`)() !== 'function') {
      throw new Error('it is not a function');
    }
  } catch (err: any) {
    throw new Error(
      `runtimeHelpers.${name} must be a self-contained function expression (${err.message})`
    );
  }
  return `const ${name} = ${src};`;
}

/**
 * Builds the per-file raw-HTML wrapper and the helper source lines it needs.
 * `lines()` must be called after the body is walked: hooks can register helpers while walking.
 */
export function createHtmlContext(
  hook: HtmlContextHook | undefined,
  runtimeHelpers: Record<string, RuntimeHelper> = {},
  filename: string
): { wrapRaw: WrapRaw | undefined; lines: () => string[] } {
  for (const name of Object.keys(runtimeHelpers)) {
    if (!IDENTIFIER.test(name)) {
      throw new Error(`runtimeHelpers key "${name}" is not a valid identifier`);
    }
  }
  const anonymous = new Map<string, string>();

  const resolveName = (result: HtmlContextResult): string | null => {
    if (!result) return null;
    if (result === true) return RTE_NAME;
    if (typeof result === 'function') {
      const src = result.toString();
      let name = anonymous.get(src);
      if (!name) {
        name = `_htlHtml${anonymous.size}`;
        anonymous.set(src, name);
      }
      return name;
    }
    if (result !== RTE_NAME && !(result in runtimeHelpers)) {
      throw new Error(
        `htmlContext returned "${result}" but runtimeHelpers has no such entry`
      );
    }
    return result;
  };

  const wrapRaw: WrapRaw | undefined = hook
    ? (expr, { context, site }) => {
        const name = resolveName(hook({ expr, context, site, filename }));
        return name ? `${name}(${expr})` : expr;
      }
    : undefined;

  return {
    wrapRaw,
    lines: () => [
      ...(RTE_NAME in runtimeHelpers ? [] : [RTE_HELPER]),
      ...Object.entries(runtimeHelpers).map(([n, h]) => toSource(n, h)),
      ...[...anonymous].map(([src, n]) => toSource(n, src)),
    ],
  };
}
