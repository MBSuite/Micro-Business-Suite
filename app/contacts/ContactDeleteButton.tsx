"use client";

import { Trash2 } from "lucide-react";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteContact } from "@/app/actions/contacts";
import { useToast } from "@/components/ToastProvider";

export default function ContactDeleteButton({ id, name }: { id: number | string; name: string }) {
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const { showToast } = useToast();

  return (
    <button
      type="button"
      aria-label={`ลบ ${name}`}
      title="ลบ"
      disabled={pending}
      onClick={() => {
        if (!confirm(`ลบผู้ติดต่อ "${name}" ใช่ไหม?`)) return;
        startTransition(async () => {
          const res = await deleteContact(id);
          if (res.success) {
            showToast("ลบรายชื่อแล้ว", "success");
            router.refresh();
          } else {
            showToast(res.error || "ลบไม่สำเร็จ", "error");
          }
        });
      }}
      className="text-violet-300 group-hover:text-white/90 hover:!text-red-200 transition-colors disabled:opacity-50"
    >
      <Trash2 size={18} />
    </button>
  );
}
