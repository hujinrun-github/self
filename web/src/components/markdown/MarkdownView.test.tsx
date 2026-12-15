import { cleanup, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it } from "vitest";

import type { MediaMap } from "../../lib/types";
import { renderWithApp } from "../../test/render";
import { MarkdownView } from "./MarkdownView";

const media: MediaMap = {
  "42": {
    content: {
      url: "/media/42/content",
      width: 1600,
      height: 900,
      mime_type: "image/jpeg",
    },
  },
  "201": {
    original: {
      url: "/media/201/original",
      mime_type: "audio/mpeg",
    },
  },
  "202": {
    original: {
      url: "/media/202/original",
      mime_type: "video/mp4",
    },
  },
};

afterEach(() => {
  cleanup();
});

describe("MarkdownView", () => {
  it("restores a table saved as separate escaped paragraphs by the visual editor", () => {
    const markdown = [
      "\\# Codex 技能清单",
      "调用 \\`$tdd\\`。",
      "\\| GitHub 地址 | 调用名 | 来源 | 分类 | 用途 | 调用示例 |",
      "\\|---|---|---|---|---|---|",
      "\\| \\<https\\://github.com/cursor/plugins/tree/main/pstack/skills/poteto-help> | \\`$poteto-help\\` | pstack | 入门 | 推荐技能 | \\`$poteto-help 测试\\` |",
    ].join("\n\n");
    const { container } = renderWithApp(<MarkdownView markdown={markdown} media={{}} />);
    expect(container.querySelectorAll("thead th")).toHaveLength(6);
    expect(container.querySelectorAll("tbody td")).toHaveLength(6);
    expect(container.querySelector("h1")).toHaveTextContent("Codex 技能清单");
    expect(container.querySelector("p code")).toHaveTextContent("$tdd");
    expect(container.querySelector("td code")).toHaveTextContent("$poteto-help");
    expect(container.querySelector("td a")).toHaveAttribute("href", "https://github.com/cursor/plugins/tree/main/pstack/skills/poteto-help");
  });

  it("leaves literal pipes, code examples and normal GFM tables alone", () => {
    const example = "\\| A | B |\n\n\\|---|---|\n\n\\| x | y |";
    const markdown = [
      "\\# 字面标题",
      "\\| 此处 \\`保留反引号\\` |",
      "```md\n" + example + "\n```",
      "| A | B |\n| --- | --- |\n| x \\| y | `z` |",
    ].join("\n\n");
    const { container } = renderWithApp(<MarkdownView markdown={markdown} media={{}} />);
    expect(container.querySelector("h1")).toBeNull();
    expect(container).toHaveTextContent("| 此处 `保留反引号` |");
    expect(container.querySelector("pre code")?.textContent).toBe(example + "\n");
    expect(container.querySelectorAll("table")).toHaveLength(1);
    expect(container.querySelector("td")).toHaveTextContent("x | y");
    expect(container.querySelector("td code")).toHaveTextContent("z");
  });

  it("renders only the restricted underline, text-color and highlight dialect", () => {
    renderWithApp(<MarkdownView markdown={'<u>下划线</u> <span data-text-color="red">**红字** <mark data-highlight="yellow">重点</mark></span>'} media={{}} />);
    expect(screen.getByText("下划线").closest("u")).toBeInTheDocument();
    expect(screen.getByText("红字").closest("strong")).toBeInTheDocument();
    expect(screen.getByText("红字").closest("span")).toHaveStyle({ color: "#b94040" });
    expect(screen.getByText("重点").closest("mark")).toHaveStyle({ backgroundColor: "#fff0a6" });
  });

  it("rejects arbitrary HTML, extra attributes, CSS values and unsupported palette names", () => {
    const markdown = '<span data-text-color="red" onclick="alert(1)">额外属性</span> <span data-text-color="url(javascript:alert(1))">CSS注入</span> <mark data-highlight="evil">非法色名</mark> <script>alert(1)</script>\n\n`<span data-text-color="red">代码示例</span>`';
    const view = renderWithApp(<MarkdownView markdown={markdown} media={{}} />);
    expect(view.container.querySelector("script,[onclick],[style*='javascript'],span[data-text-color],mark")).toBeNull();
    expect(view.container).toHaveTextContent("额外属性");
    expect(view.container).toHaveTextContent("CSS注入");
    expect(screen.getByText('<span data-text-color="red">代码示例</span>').closest("code")).toBeInTheDocument();
  });
  it("preserves saved full-width paragraph indentation through reload and markdown rendering", () => {
    const markdown = "\u3000\u3000第一段 **加粗**。\n\n\u3000\u3000第二段 [链接](https://example.test)。\n\n## 标题保持原样\n\n```text\n\u3000\u3000code\n```";
    const saved = JSON.stringify({ content_md: markdown });
    const view = renderWithApp(<MarkdownView markdown={markdown} media={{}} />);
    view.rerender(<MarkdownView markdown={JSON.parse(saved).content_md} media={{}} />);
    expect(Array.from(view.container.querySelectorAll("p"), (paragraph) => paragraph.textContent)).toEqual([
      "\u3000\u3000第一段 加粗。", "\u3000\u3000第二段 链接。",
    ]);
    expect(screen.getByRole("heading").textContent).toBe("标题保持原样");
    expect(view.container.querySelector("pre code")?.textContent).toBe("\u3000\u3000code\n");
    expect(view.container.querySelector("p strong")?.textContent).toBe("加粗");
  });

  it("keeps every heading target stable through StrictMode and repeated renders", () => {
    const view = renderWithApp(<StrictMode><MarkdownView
      headingIDs={["first", "second", "second-2"]}
      markdown={"# First\n\n## Second\n\n### Second"}
      media={{}}
    /></StrictMode>);
    expect(screen.getAllByRole("heading").map((heading) => heading.id)).toEqual(["first", "second", "second-2"]);
    view.rerender(<StrictMode><MarkdownView
      headingIDs={["updated", "last"]}
      markdown={"## Updated\n\n## Last"}
      media={{}}
    /></StrictMode>);
    expect(screen.getAllByRole("heading").map((heading) => heading.id)).toEqual(["updated", "last"]);
  });

  it("does not render raw HTML", () => {
    renderWithApp(<MarkdownView markdown={"Hello <script>alert(1)</script>"} media={{}} />);
    expect(screen.queryByText("alert(1)")).not.toBeInTheDocument();
  });

  it("removes javascript links", () => {
    renderWithApp(<MarkdownView markdown={"[bad](javascript:alert(1))"} media={{}} />);
    expect(screen.getByText("bad").closest("a")).not.toHaveAttribute("href");
  });

  it("renders safe remote images", () => {
    renderWithApp(
      <MarkdownView markdown={"![remote](https://example.com/a.png)"} media={{}} />,
    );
    const image = screen.getByRole("img", { name: "remote" });
    expect(image).toHaveAttribute("src", "https://example.com/a.png");
    expect(image).toHaveAttribute("referrerPolicy", "no-referrer");
  });

  it("loads GitHub Raw images through the accessible CDN", () => {
    renderWithApp(
      <MarkdownView
        markdown={"![remote](https://raw.githubusercontent.com/example/images/main/posts/a.png)"}
        media={{}}
      />,
    );
    expect(screen.getByRole("img", { name: "remote" })).toHaveAttribute(
      "src",
      "https://cdn.jsdelivr.net/gh/example/images@main/posts/a.png",
    );
  });

  it("previews images when pasted markdown splits the label and url across lines", () => {
    renderWithApp(
      <MarkdownView markdown={"![remote]\n(https://example.com/a.png)"} media={{}} />,
    );
    expect(screen.getByRole("img", { name: "remote" })).toHaveAttribute(
      "src",
      "https://example.com/a.png",
    );
  });

  it("applies heading anchors in markdown order", () => {
    renderWithApp(
      <MarkdownView
        headingIDs={["first-heading", "second-heading"]}
        markdown={"# First heading\n\n## Second heading"}
        media={{}}
      />,
    );

    expect(screen.getByRole("heading", { name: "First heading" })).toHaveAttribute(
      "id",
      "first-heading",
    );
    expect(screen.getByRole("heading", { name: "Second heading" })).toHaveAttribute(
      "id",
      "second-heading",
    );
  });

  it("rejects unsafe remote images", () => {
    const { container } = renderWithApp(
      <MarkdownView markdown={"![unsafe](javascript:alert(1))"} media={{}} />,
    );
    expect(container.querySelector("img")).toBeNull();
  });

  it("resolves media URLs through the media map", () => {
    renderWithApp(
      <MarkdownView markdown={"![cover](media://asset/42/content)"} media={media} />,
    );
    const image = screen.getByRole("img", { name: "cover" });
    expect(image).toHaveAttribute("src", "/media/42/content");
    expect(image).toHaveAttribute("width", "1600");
    expect(image).toHaveAttribute("height", "900");
  });

  it("resolves audio media links before safe-link validation", () => {
    renderWithApp(
      <MarkdownView markdown={"[podcast](media://asset/201/original)"} media={media} />,
    );
    expect(screen.getByText("podcast").closest("a")).toHaveAttribute(
      "href",
      "/media/201/original",
    );
  });

  it("resolves video media links before safe-link validation", () => {
    renderWithApp(<MarkdownView markdown={"[demo](media://asset/202/original)"} media={media} />);
    expect(screen.getByText("demo").closest("a")).toHaveAttribute(
      "href",
      "/media/202/original",
    );
  });
});
