import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderWithApp } from "../../test/render";
import { editorText, selectEditorText } from "../../test/prose";
import { WritingImportDialog } from "./WritingImportDialog";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function createPreviewResponse(overrides: Record<string, unknown> = {}) {
  return {
    blocking_errors: [],
    import_token: "preview-token",
    media: [
      {
        asset_id: 12,
        original_path: "images/cover.png",
        replacement_ref: "media:12",
        status: "matched",
      },
    ],
    media_map: {
      "images/cover.png": "media:12",
    },
    mode: "create",
    parsed: {
      content_md: "# Hello world",
      excerpt: "导入摘要",
      slug: "hello-world",
      tags: ["AI", "Testing"],
      title: "导入标题",
    },
    warnings: ["封面图片已自动匹配。"],
    ...overrides,
  };
}

describe("WritingImportDialog", () => {
  it("uploads a markdown file, loads preview, and shows parsed fields", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(createPreviewResponse()), {
          headers: { "Content-Type": "application/json" },
          status: 200,
        }),
      ),
    );

    renderWithApp(<WritingImportDialog mode="create" onClose={() => undefined} open />);

    await userEvent.upload(
      screen.getByLabelText("Markdown 文件"),
      new File(["# Hello world"], "draft.md", { type: "text/markdown" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "生成预览" }));

    expect(await screen.findByRole("heading", { name: "导入预览" })).toBeInTheDocument();
    expect(screen.getByDisplayValue("导入标题")).toBeInTheDocument();
    expect(editorText(screen.getByRole("textbox", { name: "摘要" }))).toBe("导入摘要");
    expect(screen.getByDisplayValue("hello-world")).toBeInTheDocument();
    expect(editorText(await screen.findByRole("textbox", { name: "正文" }))).toBe("# Hello world");
    expect(screen.getByDisplayValue("AI, Testing")).toBeInTheDocument();
    expect(screen.getByText("images/cover.png")).toBeInTheDocument();
    expect(screen.getByText("封面图片已自动匹配。")).toBeInTheDocument();
  });

  it("disables commit when blocking errors exist", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify(
            createPreviewResponse({
              blocking_errors: ["缺少封面图片对应的媒体文件。"],
            }),
          ),
          {
            headers: { "Content-Type": "application/json" },
            status: 200,
          },
        ),
      ),
    );

    renderWithApp(<WritingImportDialog mode="create" onClose={() => undefined} open />);

    await userEvent.upload(
      screen.getByLabelText("Markdown 文件"),
      new File(["# Hello world"], "draft.md", { type: "text/markdown" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "生成预览" }));

    expect(await screen.findByText("缺少封面图片对应的媒体文件。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "确认提交" })).toBeDisabled();
  });

  it("commits the preview and calls back with the saved writing", async () => {
    const onClose = vi.fn();
    const onCommitted = vi.fn();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(createPreviewResponse()), {
          headers: { "Content-Type": "application/json" },
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            writing: {
              content_md: "# Hello world",
              excerpt: "导入摘要",
              id: 41,
              slug: "hello-world",
              tags: [{ name: "AI" }, { name: "Testing" }],
              title: "导入标题",
            },
          }),
          {
            headers: { "Content-Type": "application/json" },
            status: 200,
          },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    renderWithApp(<WritingImportDialog mode="create" onClose={onClose} onCommitted={onCommitted} open />);

    await userEvent.upload(
      screen.getByLabelText("Markdown 文件"),
      new File(["# Hello world"], "draft.md", { type: "text/markdown" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "生成预览" }));
    await userEvent.clear(await screen.findByLabelText("标题"));
    await userEvent.type(screen.getByLabelText("标题"), "更新后的标题");
    await userEvent.click(screen.getByRole("button", { name: "确认提交" }));

    expect(onCommitted).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 41,
        title: "导入标题",
      }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);

    const commitBody = JSON.parse(String((fetchMock.mock.calls[1]?.[1] as RequestInit | undefined)?.body));
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/admin/writing/imports/commit");
    expect(commitBody).toMatchObject({
      import_token: "preview-token",
      payload: {
        content_md: "# Hello world",
        excerpt: "导入摘要",
        slug: "hello-world",
        tags: ["AI", "Testing"],
        title: "更新后的标题",
      },
    });
  });

  it("commits formatted preview paragraphs while preserving Markdown structure and code prefixes", async () => {
    const markdown = "---\ntitle: 示例\n---\n\n# 导入\n\n第一段\n\n    existing()\n\n```ts\n　　const keep = 1;\n```\n\n- 保留列表\n\n第二段";
    const formatted = markdown.replace("第一段", "　　第一段").replace("第二段", "　　第二段");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(createPreviewResponse({ parsed: {
        content_md: markdown, excerpt: "摘要第一段\n摘要第二段", slug: "preview", tags: [], title: "导入标题",
      } })), { headers: { "Content-Type": "application/json" }, status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ writing: { id: 41, content_md: formatted, excerpt: "　　摘要第一段\n　　摘要第二段", slug: "preview", title: "导入标题" } }), { headers: { "Content-Type": "application/json" }, status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    renderWithApp(<WritingImportDialog initialPreviewToken="preview-token" mode="create" onClose={() => undefined} open />);

    const body = await screen.findByRole("textbox", { name: "正文" });
    const excerpt = screen.getByRole("textbox", { name: "摘要" });
    selectEditorText(excerpt);
    await userEvent.click(within(screen.getByLabelText("摘要段落格式")).getByRole("button", { name: "首行缩进" }));
    selectEditorText(body);
    fireEvent.keyDown(body, { key: "Tab" });
    expect(editorText(body)).toBe(formatted);
    expect(editorText(excerpt)).toBe("　　摘要第一段\n　　摘要第二段");
    selectEditorText(excerpt);
    await userEvent.click(within(screen.getByLabelText("摘要段落格式")).getByRole("button", { name: "加粗" }));
    await userEvent.click(screen.getByRole("button", { name: "确认提交" }));

    const commitBody = JSON.parse(String((fetchMock.mock.calls[1]?.[1] as RequestInit | undefined)?.body));
    expect(commitBody.payload).toMatchObject({ content_md: formatted, excerpt: "　　摘要第一段\n　　摘要第二段" });
    expect(commitBody.payload.text_styles.excerpt).toEqual(expect.arrayContaining([expect.objectContaining({ bold: true })]));
  });
});
