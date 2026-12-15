import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { FileTreeContextMenu } from "./FileTreeContextMenu";
import { TauriInvokeError } from "../../infrastructure/tauri/invoke";

const onClose = vi.fn();
const onRefresh = vi.fn();
const onOpenPath = vi.fn();

vi.mock("../../application/workspace/workspace-store", () => ({
  fileOperationsService: {
    duplicatePath: vi.fn(),
    trashPath: vi.fn(),
    movePath: vi.fn(),
    createFile: vi.fn(),
    createFolder: vi.fn(),
    renamePath: vi.fn(),
  },
}));

vi.mock("../../infrastructure/tauri/dialog-adapter", () => ({
  dialogAdapter: {
    openFolder: vi.fn(),
  },
}));

vi.mock("../../infrastructure/tauri/reveal-adapter", () => ({
  revealInFileManager: vi.fn(),
}));

import { fileOperationsService } from "../../application/workspace/workspace-store";
import { revealInFileManager } from "../../infrastructure/tauri/reveal-adapter";

const target = {
  path: "/workspace/note.md",
  kind: "file" as const,
  isDir: false,
  name: "note.md",
};

async function renderMenu(position = { x: 10, y: 10 }, language: "en" | "ar" = "en") {
  await initI18n(language);
  // Match FileTree: closing the context menu unmounts its entire subtree.
  function MenuHost() {
    const [open, setOpen] = useState(true);
    return open ? (
      <FileTreeContextMenu
        target={target}
        position={position}
        onClose={() => {
          onClose();
          setOpen(false);
        }}
        onRefresh={onRefresh}
        onOpenPath={onOpenPath}
      />
    ) : null;
  }
  return render(
    <I18nextProvider i18n={i18n}>
      <MenuHost />
    </I18nextProvider>,
  );
}

describe("FileTreeContextMenu", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it("keeps rename open through pointer input and submits once", async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    vi.mocked(fileOperationsService.renamePath).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve(null);
      }),
    );
    await renderMenu();
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    const dialog = screen.getByRole("dialog", { name: "Rename" });
    const input = within(dialog).getByRole<HTMLInputElement>("textbox", {
      name: "New name",
    });
    expect(input).toHaveFocus();
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(4);
    await user.click(input);
    await user.clear(input);
    const submit = within(dialog).getByRole("button", { name: "Rename" });
    expect(submit).toBeDisabled();
    await user.type(input, "renamed.md");
    expect(onClose).not.toHaveBeenCalled();
    expect(input).toHaveValue("renamed.md");
    await user.click(submit);
    fireEvent.submit(input.form!);
    expect(fileOperationsService.renamePath).toHaveBeenCalledOnce();
    expect(fileOperationsService.renamePath).toHaveBeenCalledWith(
      target.path,
      "renamed.md",
      expect.any(Object),
    );
    expect(submit).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(onClose).toHaveBeenCalledOnce();
    expect(dialog).not.toBeInTheDocument();
  });

  it("defaults to Cancel in Trash, cycles Tab and restores focus", async () => {
    const user = userEvent.setup();
    render(<button type="button">Tree opener</button>);
    const opener = screen.getByRole("button", { name: "Tree opener" });
    opener.focus();
    await renderMenu();
    await user.click(screen.getByRole("menuitem", { name: "Move to Trash" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    const dialog = screen.getByRole("dialog", { name: "Move to Trash?" });
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveFocus();
    await user.tab({ shift: true });
    expect(within(dialog).getByRole("button", { name: "Move to Trash" })).toHaveFocus();
    await user.tab();
    expect(cancel).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(fileOperationsService.trashPath).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
    expect(opener).toHaveFocus();
  });

  it("keeps Trash open until confirmation and ignores duplicate clicks", async () => {
    const user = userEvent.setup();
    let finish!: () => void;
    vi.mocked(fileOperationsService.trashPath).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve(null);
      }),
    );
    await renderMenu();
    await user.click(screen.getByRole("menuitem", { name: "Move to Trash" }));
    const confirm = screen.getByRole("button", { name: "Move to Trash" });
    await user.pointer({ target: confirm, keys: "[MouseLeft>]" });
    expect(onClose).not.toHaveBeenCalled();
    expect(fileOperationsService.trashPath).not.toHaveBeenCalled();
    await user.pointer({ target: confirm, keys: "[/MouseLeft]" });
    fireEvent.click(confirm);
    expect(confirm).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
    expect(fileOperationsService.trashPath).toHaveBeenCalledOnce();
    await act(async () => finish());
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each(["Rename", "Move to Trash"])(
    "cancels %s on Escape without mutation",
    async (name) => {
      const user = userEvent.setup();
      await renderMenu();
      await user.click(screen.getByRole("menuitem", { name }));
      await user.keyboard("{Escape}");
      expect(onClose).toHaveBeenCalledOnce();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(fileOperationsService.renamePath).not.toHaveBeenCalled();
      expect(fileOperationsService.trashPath).not.toHaveBeenCalled();
    },
  );

  it("navigates menu actions by keyboard, wraps and dismisses on Escape", async () => {
    const user = userEvent.setup();
    await renderMenu();
    const items = screen.getAllByRole("menuitem");
    expect(items[0]).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(items[items.length - 1]).toHaveFocus();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(items[1]).toHaveFocus();
    await user.keyboard("{End}");
    expect(items[items.length - 1]).toHaveFocus();
    await user.keyboard("{Home}");
    expect(items[0]).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("dismisses only the menu on outside pointer input", async () => {
    const user = userEvent.setup();
    await renderMenu();
    await user.click(document.body);
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("keeps the menu inside the viewport, including after resize", async () => {
    const geometry = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 180, 210));
    await renderMenu({ x: window.innerWidth - 1, y: window.innerHeight - 1 });
    const menu = screen.getByRole("menu");
    expect(menu.style.left).toBe(`${window.innerWidth - 188}px`);
    expect(menu.style.top).toBe(`${window.innerHeight - 218}px`);
    geometry.mockReturnValue(new DOMRect(0, 0, 250, 230));
    fireEvent(window, new Event("resize"));
    expect(menu.style.left).toBe(`${window.innerWidth - 258}px`);
    expect(menu.style.top).toBe(`${window.innerHeight - 238}px`);
  });

  it("places the right edge at the pointer in Arabic and clamps the top", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 180, 210),
    );
    await renderMenu({ x: 360, y: 0 }, "ar");
    const menu = screen.getByRole("menu");
    expect(menu.style.left).toBe("180px");
    expect(menu.style.top).toBe("8px");
  });

  it("dispatches workspace-error when duplicate fails", async () => {
    const user = userEvent.setup();
    const events: string[] = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent<string>).detail);
    };
    window.addEventListener("workspace-error", listener);

    vi.mocked(fileOperationsService.duplicatePath).mockRejectedValue(
      new TauriInvokeError({
        code: "WRITE_FAILED",
        messageKey: "errors.writeFailed",
        safeDetails: undefined,
        retryable: false,
        causeId: undefined,
      }),
    );

    await renderMenu();
    await user.click(screen.getByRole("menuitem", { name: "Duplicate" }));

    await vi.waitFor(() => {
      expect(events).toEqual(["The file could not be written."]);
    });

    window.removeEventListener("workspace-error", listener);
  });

  it("shows trash confirmation before moving to trash", async () => {
    const user = userEvent.setup();
    vi.mocked(fileOperationsService.trashPath).mockResolvedValue({
      result: {
        canonicalPath: "/workspace/note.md",
        displayPath: "note.md",
        previousPath: "/workspace/note.md",
        parentPath: "/workspace",
        isDir: false,
      },
      refresh: { parentPath: "/workspace" },
    } as Awaited<ReturnType<typeof fileOperationsService.trashPath>>);

    await renderMenu();
    await user.click(screen.getByRole("menuitem", { name: "Move to Trash" }));

    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText('Move "note.md" to the Trash?')).toBeInTheDocument();
    expect(fileOperationsService.trashPath).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Move to Trash" }));

    await vi.waitFor(() => {
      expect(fileOperationsService.trashPath).toHaveBeenCalledOnce();
    });
  });

  it("toasts messageKey when reveal in file manager fails", async () => {
    const user = userEvent.setup();
    const events: string[] = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent<string>).detail);
    };
    window.addEventListener("workspace-error", listener);

    vi.mocked(revealInFileManager).mockRejectedValue(
      new TauriInvokeError({
        code: "FILE_NOT_FOUND",
        messageKey: "errors.fileNotFound",
        safeDetails: undefined,
        retryable: false,
        causeId: undefined,
      }),
    );

    await renderMenu();
    await user.click(screen.getByRole("menuitem", { name: "Reveal in File Manager" }));

    await vi.waitFor(() => {
      expect(events).toEqual(["The file or folder could not be found."]);
    });

    window.removeEventListener("workspace-error", listener);
  });
});
