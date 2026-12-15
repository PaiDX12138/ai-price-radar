"use client";
import { useState } from "react";
import { Check, Copy, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function CopyButton({
  text,
  label = "复制",
  visible = false,
}: {
  text: string;
  label?: string;
  visible?: boolean;
}) {
  const [state, set] = useState<"done" | "error" | null>(null);
  const Icon = state === "done" ? Check : state === "error" ? X : Copy;
  const message = state === "done" ? "已复制" : state === "error" ? "复制失败" : label;
  return (
    <Button
      variant="ghost"
      size={visible ? "sm" : "icon-xs"}
      aria-label={message}
      data-tooltip={message}
      className={cn("text-muted-foreground hover:text-foreground", state === "done" && "text-[var(--apr-ink)]")}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          set("done");
        } catch {
          set("error");
        }
        setTimeout(() => set(null), 1600);
      }}
    >
      <Icon className="size-3.5" />
      {visible && message}
    </Button>
  );
}
const pattern =
  /("(?:\\.|[^"\\])*"(?=\s*:)|"(?:\\.|[^"\\])*"|'[^'\n]*'|\b(?:true|false|null|import|await|const|new|return|var|using|func|defer|curl|GET|if|throw|class|public|static|void|let)\b|-?\b\d+(?:\.\d+)?\b)/g;
export function Code({ text, className }: { text: string; className?: string }) {
  const tokens = text.length < 20000 ? text.split(pattern) : [text];
  return (
    <pre
      tabIndex={0}
      className={cn(
        "max-h-80 min-w-0 overflow-auto px-4 py-3 font-mono text-[12px] leading-[1.75] whitespace-pre-wrap break-all selection:bg-muted-foreground/25",
        className,
      )}
    >
      <code>
        {tokens.map((s, i) =>
          i % 2 === 0 ? (
            s
          ) : (
            <span
              key={i}
              className={
                /^["']/.test(s)
                  ? tokens[i + 1]?.trimStart().startsWith(":")
                    ? "text-sky-800 dark:text-sky-300"
                    : "text-[var(--apr-ink)]"
                  : /^-?\d/.test(s)
                    ? "text-[var(--apr-amber)]"
                    : "text-violet-700 dark:text-violet-300"
              }
            >
              {s}
            </span>
          ),
        )}
      </code>
    </pre>
  );
}
