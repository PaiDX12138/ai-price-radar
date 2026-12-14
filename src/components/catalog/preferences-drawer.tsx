"use client";

import dynamic from "next/dynamic";
import { Bookmark } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

const SavedLists = dynamic(() => import("./saved-lists"), {
  loading: () => <p className="text-center text-xs text-muted-foreground">正在加载…</p>,
});

export function PreferencesDrawer() {
  return (
    <Dialog>
      <DialogTrigger
        aria-label="我的收藏与拉黑" data-tooltip="我的收藏与拉黑"
        render={<Button variant="ghost" size="icon-sm" className="text-muted-foreground" />}
      >
        <Bookmark aria-hidden className="size-4" />
      </DialogTrigger>
      <DialogContent side="right" className="gap-0 p-0">
        <DialogTitle className="flex h-13 shrink-0 items-center gap-2 px-5 pr-14 text-sm font-semibold">
          <Bookmark aria-hidden className="size-4 text-muted-foreground" />收藏与拉黑
        </DialogTitle>
        <DialogDescription className="sr-only">按当前浏览器保存，拉黑后首页和报价列表不再显示该店报价。</DialogDescription>
        <SavedLists />
      </DialogContent>
    </Dialog>
  );
}
