"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export default function InventoryRestockPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/owner/inventory");
  }, [router]);

  return (
    <div className="max-w-xl mx-auto py-16 px-4 text-center space-y-4">
      <div className="rounded-3xl border border-[#2A2B30] bg-[#1A1B1E] p-8 space-y-3">
        <p className="text-sm font-bold text-white font-display">
          Redirecting to Inventory...
        </p>
        <p className="text-xs text-[#A1A1AA]">
          Restocking and stock adjustments are now available directly on each inventory row.
        </p>
        <Link
          href="/owner/inventory"
          className="inline-flex items-center justify-center px-5 py-2.5 rounded-2xl bg-[#F97316] hover:bg-[#EA580C] text-xs font-bold text-white transition shadow-[0_0_12px_rgba(249,115,22,0.3)]"
        >
          Go to Inventory
        </Link>
      </div>
    </div>
  );
}