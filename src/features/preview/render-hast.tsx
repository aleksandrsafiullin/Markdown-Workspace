import type { Element, Root as HastRoot } from "hast";
import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import { createContext, createElement, Fragment, useContext } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
import { EditableBlock } from "./EditableBlock";
import { CodeBlock } from "./components/CodeBlock";
import { MermaidBlock } from "./components/MermaidBlock";
import { isAlertKind, PreviewAlert } from "./components/PreviewAlert";
import { PreviewImage } from "./components/PreviewImage";
import { PreviewLink } from "./components/PreviewLink";
import type { EditableProjection } from "../../domain/preview/editable-projection";
import type { PreviewContextValue } from "./preview-context";

const RenderingContext = createContext<PreviewContextValue | null>(null);
function useRenderingContext(): PreviewContextValue {
  const context = useContext(RenderingContext);
  if (!context) throw new Error("Preview rendering context is missing");
  return context;
}
function getProperty(node: Element, key: string): string | undefined {
  const value = node.properties?.[key];
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return String(value[0]);
  return value !== undefined ? String(value) : undefined;
}
function getClassName(node: Element): string {
  const name = node.properties?.className;
  return Array.isArray(name) ? name.map(String).join(" ") : name ? String(name) : "";
}
function findCodeChild(node: Element): Element | undefined {
  return node.children.find(
    (child): child is Element => child.type === "element" && child.tagName === "code",
  );
}
function extractCode(node: Element): string {
  return (
    findCodeChild(node)
      ?.children.filter((child) => child.type === "text")
      .map((child) => child.value)
      .join("") ?? ""
  );
}
function extractLanguage(node: Element): string {
  const name = findCodeChild(node)?.properties?.className;
  const classes = Array.isArray(name) ? name.map(String) : name ? [String(name)] : [];
  return classes.find((value) => value.startsWith("language-"))?.slice(9) ?? "text";
}
interface EditingLookups {
  readonly blocks: ReadonlyMap<string, EditableProjection>;
  readonly atoms: ReadonlySet<string>;
}
const editingLookups = new WeakMap<readonly EditableProjection[], EditingLookups>();
function lookups(blocks: readonly EditableProjection[]): EditingLookups {
  const cached = editingLookups.get(blocks);
  if (cached) return cached;
  const indexed = new Map<string, EditableProjection>();
  const atoms = new Set<string>();
  for (const block of blocks) {
    indexed.set(`${block.tag}:${block.from}:${block.to}`, block);
    for (const char of block.characters)
      if (char.protected) atoms.add(`${char.from}:${char.to}`);
  }
  const result = { blocks: indexed, atoms };
  editingLookups.set(blocks, result);
  return result;
}
function opaque(
  node: Element | undefined,
  children: React.ReactNode,
  context: PreviewContextValue,
): React.ReactNode {
  const start = node?.position?.start.offset;
  const end = node?.position?.end.offset;
  const protectedCharacter = context.editing
    ? lookups(context.editing.blocks).atoms.has(`${start}:${end}`)
    : false;
  return protectedCharacter ? (
    <span contentEditable={false} className="preview-editing__atom">
      {children}
    </span>
  ) : (
    children
  );
}
function renderEditableElement(
  tag: string,
  node: Element | undefined,
  children: React.ReactNode,
  props: React.HTMLAttributes<HTMLElement>,
  context: PreviewContextValue,
): React.ReactNode {
  const editing = context.editing;
  const block = editing
    ? lookups(editing.blocks).blocks.get(
        `${tag === "th" ? "td" : tag}:${node?.position?.start.offset}:${node?.position?.end.offset}`,
      )
    : undefined;
  if (block && editing?.tailFrom != null && block.from >= editing.tailFrom) return null;
  return block && editing ? (
    <EditableBlock block={block} editing={editing} tag={tag} {...props}>
      {children}
    </EditableBlock>
  ) : (
    createElement(tag, props, children)
  );
}
type NodeProps = React.HTMLAttributes<HTMLElement> & { readonly node?: Element };
function blockComponent(tag: string) {
  return function PreviewEditableElement({ node, children, ...props }: NodeProps) {
    const context = useRenderingContext();
    return renderEditableElement(tag, node, children, props, context);
  };
}
function createHeading(tag: "h1" | "h2" | "h3" | "h4" | "h5" | "h6") {
  return function PreviewHeading({ node, children, ...props }: NodeProps) {
    const context = useRenderingContext();
    const headingId = props.id ?? (node ? getProperty(node, "id") : undefined);
    return (
      <div className="preview-heading">
        {headingId ? (
          <a
            className="preview-heading__anchor"
            tabIndex={-1}
            href={`#${headingId}`}
            aria-hidden="true"
          >
            #
          </a>
        ) : null}
        {renderEditableElement(
          tag,
          node,
          children,
          { ...props, id: headingId },
          context,
        )}
      </div>
    );
  };
}
// Use the content direction for the whole list. WebKit positions markers
// inconsistently when each list item resolves its bidi direction separately.
function directionalContainer(tag: "ol" | "ul" | "blockquote") {
  return function DirectionalContainer({ node: _node, children, ...props }: NodeProps) {
    return createElement(tag, { ...props, dir: props.dir ?? "auto" }, children);
  };
}
/** Stable component identities retain the focused block through worker/provider updates. */
const COMPONENTS = {
  a: function PreviewAnchor({
    node,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { node?: Element }) {
    const context = useRenderingContext();
    return opaque(node, <PreviewLink {...props} previewContext={context} />, context);
  },
  img: function PreviewPicture({
    node,
    ...props
  }: React.ImgHTMLAttributes<HTMLImageElement> & { node?: Element }) {
    const context = useRenderingContext();
    return opaque(node, <PreviewImage {...props} previewContext={context} />, context);
  },
  span: function PreviewSpan({ node, children, ...props }: NodeProps) {
    return opaque(node, <span {...props}>{children}</span>, useRenderingContext());
  },
  code: function PreviewInlineCode({ node, children, ...props }: NodeProps) {
    return opaque(node, <code {...props}>{children}</code>, useRenderingContext());
  },
  sup: function PreviewSup({ node, children, ...props }: NodeProps) {
    return opaque(node, <sup {...props}>{children}</sup>, useRenderingContext());
  },
  br: function PreviewBreak({ node, ...props }: NodeProps) {
    return opaque(node, <br {...props} />, useRenderingContext());
  },
  p: blockComponent("p"),
  li: blockComponent("li"),
  ol: directionalContainer("ol"),
  ul: directionalContainer("ul"),
  blockquote: directionalContainer("blockquote"),
  td: blockComponent("td"),
  th: blockComponent("th"),
  pre: function PreviewCodeBlock({ node, children, ...props }: NodeProps) {
    if (!node || !findCodeChild(node)) return <pre {...props}>{children}</pre>;
    return (
      <CodeBlock
        code={extractCode(node)}
        language={extractLanguage(node)}
        sourceLine={getProperty(node, "dataSourceLine")}
      />
    );
  },
  div: function PreviewDiv({ node, children, ...props }: NodeProps) {
    if (!node) return <div {...props}>{children}</div>;
    if (getClassName(node).includes("mermaid-block"))
      return (
        <MermaidBlock
          source={getProperty(node, "dataMermaidSource") ?? ""}
          sourceLine={getProperty(node, "dataSourceLine")}
        />
      );
    if (getClassName(node).includes("markdown-alert")) {
      const kind = getProperty(node, "dataAlertKind");
      if (isAlertKind(kind))
        return (
          <PreviewAlert kind={kind} sourceLine={getProperty(node, "dataSourceLine")}>
            {children}
          </PreviewAlert>
        );
    }
    return <div {...props}>{children}</div>;
  },
  h1: createHeading("h1"),
  h2: createHeading("h2"),
  h3: createHeading("h3"),
  h4: createHeading("h4"),
  h5: createHeading("h5"),
  h6: createHeading("h6"),
};
export function renderHastToReact(
  hast: HastRoot,
  previewContext: PreviewContextValue,
): React.ReactNode {
  return (
    <RenderingContext.Provider value={previewContext}>
      {toJsxRuntime(hast, {
        Fragment,
        jsx,
        jsxs,
        passNode: true,
        components: COMPONENTS,
      })}
    </RenderingContext.Provider>
  );
}
