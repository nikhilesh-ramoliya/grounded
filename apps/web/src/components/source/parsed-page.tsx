"use client";

import { useMemo } from "react";
import Markdown, { type Components, type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import { createQuotedBlockMatcher } from "@/lib/highlight";

type HastElement = NonNullable<ExtraProps["node"]>;
type HastNode = HastElement | HastElement["children"][number];

function collectText(node: HastNode): string {
  if (node.type === "text") return node.value;
  if (node.type === "element") return node.children.map(collectText).join(" ");
  return "";
}

const isHeaderRow = (row: HastElement) =>
  row.children.some((cell) => cell.type === "element" && cell.tagName === "th");

// `node` is react-markdown's syntax tree node: it is read for its text and must not reach the DOM element.
function createHighlightingComponents(quote: string): Components {
  const isQuoted = createQuotedBlockMatcher(quote);
  const mark = (node: HastElement | undefined) => (node && isQuoted(collectText(node)) ? "" : undefined);

  return {
    p: ({ node, ...props }) => <p {...props} data-quoted={mark(node)} />,
    li: ({ node, ...props }) => <li {...props} data-quoted={mark(node)} />,
    // A quoted table row repeats its column headers, so the header row would match every quote.
    tr: ({ node, ...props }) => <tr {...props} data-quoted={node && isHeaderRow(node) ? undefined : mark(node)} />,
    table: ({ node: _node, ...props }) => (
      <div className="overflow-x-auto">
        <table {...props} />
      </div>
    ),
  };
}

// Document text is untrusted: no rehype-raw, and links and images become text so nothing can load or navigate to a URL.
const DISALLOWED = ["a", "img"];

interface Props {
  content: string;
  quote: string;
}

export function ParsedPage({ content, quote }: Props) {
  const components = useMemo(() => createHighlightingComponents(quote), [quote]);
  return (
    <div className="parsed-page">
      <Markdown remarkPlugins={[remarkGfm]} disallowedElements={DISALLOWED} unwrapDisallowed components={components}>
        {content}
      </Markdown>
    </div>
  );
}
