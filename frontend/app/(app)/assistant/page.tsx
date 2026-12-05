"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import clsx from "clsx";
import { MessageSquare, Pencil, Plus, Trash2 } from "lucide-react";
import { del, get, patch, post } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import type { Conversation } from "@/lib/types";
import { ChatPanel } from "@/features/chat/ChatPanel";
import { useDialogs } from "@/components/ui";

function Assistant() {
  const params = useSearchParams();
  const router = useRouter();
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [active, setActive] = useState<string | null>(params.get("c"));
  const { confirm, prompt, toast } = useDialogs();

  const load = useCallback(() => get<Conversation[]>("/conversations").then(setConvs).catch(() => undefined), []);
  useEffect(() => {
    load();
  }, [load]);

  const select = (id: string | null) => {
    setActive(id);
    router.replace(id ? `/assistant?c=${id}` : "/assistant");
  };

  const ensure = useCallback(async () => {
    const c = await post<Conversation>("/conversations", {});
    setActive(c.id);
    router.replace(`/assistant?c=${c.id}`);
    return c.id;
  }, [router]);

  return (
    <div className="-mx-5 -my-7 flex h-[calc(100vh-0px)] md:-mx-8">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-line md:flex">
        <div className="p-3">
          <button className="btn-primary w-full" onClick={() => select(null)}>
            <Plus className="h-4 w-4" /> New chat
          </button>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3" aria-label="Conversations">
          {convs.length === 0 && <p className="px-2 text-xs text-mute">Your conversation history appears here.</p>}
          {convs.map((c) => (
            <div key={c.id} className={clsx("group flex items-center rounded-lg", active === c.id ? "bg-card2" : "hover:bg-card")}>
              <button className="min-w-0 flex-1 px-3 py-2 text-left" onClick={() => select(c.id)}>
                <div className="flex items-center gap-2 text-sm">
                  <MessageSquare className="h-3.5 w-3.5 shrink-0 text-mute" />
                  <span className="truncate">{c.title}</span>
                </div>
                <div className="pl-5 text-[10px] text-mute">{timeAgo(c.updated_at)}</div>
              </button>
              <div className="hidden pr-1 group-hover:flex">
                <button className="icon-btn" aria-label="Rename" onClick={async () => {
                  const title = await prompt({ title: "Rename conversation", label: "Title", initial: c.title });
                  if (title) { await patch(`/conversations/${c.id}`, { title }); load(); }
                }}><Pencil className="h-3.5 w-3.5" /></button>
                <button className="icon-btn" aria-label="Delete" onClick={async () => {
                  if (!(await confirm({ title: "Delete conversation?", message: "This conversation will be permanently deleted.", confirmLabel: "Delete", danger: true }))) return;
                  try { await del(`/conversations/${c.id}`); if (active === c.id) select(null); load(); toast("Conversation deleted"); } catch (e) { toast((e as Error).message, "bad"); }
                }}><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            </div>
          ))}
        </nav>
      </aside>
      <section className="flex min-w-0 flex-1 flex-col">
        <ChatPanel conversationId={active} ensureConversation={ensure} onTitle={load} />
      </section>
    </div>
  );
}

export default function AssistantPage() {
  return (
    <Suspense>
      <Assistant />
    </Suspense>
  );
}
