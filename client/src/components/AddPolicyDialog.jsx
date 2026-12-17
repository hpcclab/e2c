import { useLayoutEffect, useRef, useState } from "react";
import { MdContentCopy } from "react-icons/md";
import { DEFAULT_JAVASCRIPT_POLICY } from "../utils/javascriptPolicy.js";

function JavaScriptTemplate() {
  const sourceField = useRef(null);
  const [feedback, setFeedback] = useState("");

  async function copyTemplate() {
    try {
      await navigator.clipboard.writeText(DEFAULT_JAVASCRIPT_POLICY);
      setFeedback("Copied");
    } catch {
      // Clipboard access can be disabled on a shared or non-HTTPS installation.
      sourceField.current?.focus();
      sourceField.current?.select();
      setFeedback("Template selected. Press Ctrl+C or ⌘C to copy.");
    }
  }

  return (
    <section aria-labelledby="policy-template-title">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 id="policy-template-title" className="mr-auto font-semibold text-gray-900">
          JavaScript template
        </h3>
        <span role="status" className="text-sm text-blue-800">{feedback}</span>
        <button
          type="button"
          onClick={copyTemplate}
          className="inline-flex items-center gap-2 rounded-md border border-blue-200 px-3 py-1.5 text-sm font-semibold text-blue-700 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-600"
        >
          <MdContentCopy aria-hidden="true" />
          Copy template
        </button>
      </div>
      <textarea
        ref={sourceField}
        aria-labelledby="policy-template-title"
        readOnly
        spellCheck={false}
        rows={11}
        value={DEFAULT_JAVASCRIPT_POLICY}
        className="block w-full resize-none select-text rounded-lg bg-slate-900 p-4 font-mono text-[13px] leading-5 text-slate-100 selection:bg-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600"
      />
    </section>
  );
}

export default function AddPolicyDialog({ children, showTemplate, canAdd, error, onAdd, onCancel }) {
  const dialogRef = useRef(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    // A native modal centers above the canvas, traps focus, and restores it on close.
    dialog.showModal();
    return () => dialog.close();
  }, []);

  function handleSubmit(event) {
    event.preventDefault();
    if (canAdd) {
      onAdd();
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="add-policy-title"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      className="fixed inset-0 m-auto h-fit max-h-[calc(100dvh-2rem)] w-[46rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl bg-white p-0 text-left shadow-2xl backdrop:bg-slate-950/40"
    >
      <form onSubmit={handleSubmit} className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <header className="shrink-0 px-5 pt-5 sm:px-6">
          <h2 id="add-policy-title" className="text-xl font-bold text-gray-900">Add policy</h2>
        </header>
        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6">
          {children}
          {showTemplate && <JavaScriptTemplate />}
        </div>
        <footer className="shrink-0 space-y-2 border-t border-gray-200 bg-gray-50 px-5 py-3 sm:px-6">
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <p className="mr-auto text-xs text-gray-600">Save the load balancer to apply this policy.</p>
            <button
              type="button"
              onClick={onCancel}
              className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canAdd}
              className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-600"
            >
              Add and select
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
