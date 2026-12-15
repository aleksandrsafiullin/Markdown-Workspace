import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import remarkSupersub from "remark-supersub";
import { unified } from "unified";
// Only parser work runs synchronously during a caret handoff. Rendering remains
// in the worker; these extensions match the normal preview grammar.
export const editableMarkdownParser = unified()
  .use(remarkParse)
  .use(remarkGfm, { singleTilde: false })
  .use(remarkSupersub)
  .use(remarkFrontmatter, ["yaml", "toml"])
  .use(remarkMath);
