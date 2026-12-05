declare global {
  interface Window {
    pywebview?: {
      api?: {
        save_text_file?: (
          content: string,
          suggestedName: string
        ) => Promise<{ saved: boolean; path?: string; cancelled?: boolean; error?: string }>;
      };
    };
  }
}

export function isDesktopApp(): boolean {
  return Boolean(window.pywebview?.api);
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export async function downloadTextFile(
  content: string,
  suggestedName = 'regular text output.txt'
): Promise<{ saved: boolean; path?: string; cancelled?: boolean }> {
  // Use native Windows Save Dialog when running inside PyWebView desktop executable
  if (window.pywebview?.api?.save_text_file) {
    try {
      return await window.pywebview.api.save_text_file(content, suggestedName);
    } catch {
      // Fall through to browser download
    }
  }

  // Standard browser download
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = suggestedName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { saved: true };
}
