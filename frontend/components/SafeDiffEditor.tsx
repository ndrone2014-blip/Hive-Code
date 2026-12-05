"use client";

import { useEffect, useMemo, useRef } from "react";
import { DiffEditor, type DiffEditorProps, type Monaco } from "@monaco-editor/react";

/**
 * DiffEditor that owns its two models and disposes them only after the widget is gone.
 * (The stock component disposes the models first, which throws "TextModel got disposed
 * before DiffEditorWidget model got reset" when a dialog closes.)
 */
export function SafeDiffEditor(props: DiffEditorProps) {
  const id = useMemo(() => Math.random().toString(36).slice(2), []);
  const monacoRef = useRef<Monaco | null>(null);
  const original = `hive-diff://${id}/original`;
  const modified = `hive-diff://${id}/modified`;
  useEffect(() => () => {
    const m = monacoRef.current;
    setTimeout(() => {
      for (const p of [original, modified]) m?.editor.getModel(m.Uri.parse(p))?.dispose();
    }, 0);
  }, [original, modified]);
  return (
    <DiffEditor
      {...props}
      originalModelPath={original}
      modifiedModelPath={modified}
      keepCurrentOriginalModel
      keepCurrentModifiedModel
      onMount={(editor, monaco) => { monacoRef.current = monaco; props.onMount?.(editor, monaco); }}
    />
  );
}
