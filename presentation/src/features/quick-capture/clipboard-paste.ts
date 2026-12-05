import { readDesktopShell } from "@/lib/desktop-shell";

export async function readClipboardImageFile(): Promise<File | null> {
  const shell = readDesktopShell();
  if (!shell?.readClipboardImage) return null;
  try {
    const payload = await shell.readClipboardImage();
    if (!payload?.pngBase64) return null;
    const binary = atob(payload.pngBase64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new File([bytes], "clipboard.png", { type: payload.mimeType || "image/png" });
  } catch {
    return null;
  }
}

export async function readClipboardText(input?: HTMLInputElement | null): Promise<string> {
  const shell = readDesktopShell();
  if (shell?.readClipboardText) {
    try {
      const text = await shell.readClipboardText();
      if (!text.trim()) throw new Error("clipboard_empty");
      return text;
    } catch (error) {
      if (error instanceof Error && error.message === "clipboard_empty") throw error;
      // fall through to browser APIs
    }
  }

  if (typeof navigator !== "undefined" && navigator.clipboard?.readText) {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) throw new Error("clipboard_empty");
      return text;
    } catch (error) {
      if (error instanceof Error && error.name === "NotAllowedError") {
        throw new Error("clipboard_unavailable");
      }
      if (error instanceof Error && error.message === "clipboard_empty") throw error;
    }
  }

  if (!input) {
    throw new Error("clipboard_unavailable");
  }

  const hidden = document.createElement("textarea");
  hidden.setAttribute("aria-hidden", "true");
  hidden.style.position = "fixed";
  hidden.style.left = "-9999px";
  document.body.appendChild(hidden);
  hidden.focus();
  const pasted = document.execCommand("paste");
  const hiddenText = hidden.value;
  hidden.remove();
  if (pasted && hiddenText.trim()) return hiddenText;
  if (pasted && !hiddenText.trim()) throw new Error("clipboard_empty");

  return await new Promise<string>((resolve, reject) => {
    const onPaste = (event: ClipboardEvent) => {
      input.removeEventListener("paste", onPaste);
      const text = event.clipboardData?.getData("text/plain") ?? "";
      event.preventDefault();
      if (!text.trim()) {
        reject(new Error("clipboard_empty"));
        return;
      }
      resolve(text);
    };
    input.addEventListener("paste", onPaste);
    input.focus();
    const inputPasted = document.execCommand("paste");
    if (!inputPasted) {
      input.removeEventListener("paste", onPaste);
      reject(new Error("clipboard_unavailable"));
    }
    window.setTimeout(() => {
      input.removeEventListener("paste", onPaste);
      if (input.value.trim()) resolve(input.value);
      else reject(new Error("clipboard_unavailable"));
    }, 750);
  });
}
