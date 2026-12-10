"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

const DISCLAIMER_STORAGE_KEY = "logitrack_disclaimer_accepted";
let inMemorySessionAccepted = false;

export function DisclaimerModal() {
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);
  const agreeButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogCardRef = useRef<HTMLDivElement | null>(null);

  const isLegalRoute = pathname === "/terms" || pathname === "/privacy";

  useEffect(() => {
    if (isLegalRoute) {
      setIsOpen(false);
      return;
    }

    let accepted = inMemorySessionAccepted;
    try {
      if (window.localStorage.getItem(DISCLAIMER_STORAGE_KEY) === "true") {
        accepted = true;
      }
    } catch {
      accepted = inMemorySessionAccepted;
    }

    setIsOpen(!accepted);
  }, [isLegalRoute]);

  useEffect(() => {
    if (!isOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const frameId = window.requestAnimationFrame(() => {
      agreeButtonRef.current?.focus();
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      if (event.key === "Tab") {
        const container = dialogCardRef.current;
        if (!container) return;
        const focusable = Array.from(
          container.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusable.length === 0) {
          event.preventDefault();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey) {
          if (
            document.activeElement === first ||
            !container.contains(document.activeElement)
          ) {
            event.preventDefault();
            last.focus();
          }
        } else if (
          document.activeElement === last ||
          !container.contains(document.activeElement)
        ) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);

    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener("keydown", handleKeyDown, true);
      document.body.style.overflow = previousOverflow;
    };
  }, [isOpen]);

  const handleAgree = () => {
    inMemorySessionAccepted = true;
    try {
      window.localStorage.setItem(DISCLAIMER_STORAGE_KEY, "true");
    } catch {
      // Fall back to in-memory session acceptance when storage is unavailable
    }
    setIsOpen(false);
  };

  if (!isOpen || isLegalRoute) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="logitrack-disclaimer-title"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <div
        ref={dialogCardRef}
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 text-slate-800 shadow-2xl"
      >
        <h2
          id="logitrack-disclaimer-title"
          className="font-serif text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 mb-4"
        >
          Disclaimer
        </h2>

        <div className="space-y-3 text-sm leading-relaxed text-slate-700">
          <p>
            LogiTrack provides digital logistics management, inventory
            administration, dispatch coordination, and order-tracking tools.
            Information, statuses, and analytical summaries presented on the
            platform are provided solely for operational convenience.
          </p>
          <p>
            Nothing displayed on this platform constitutes legal, financial,
            tax, regulatory, or other professional advice, and no advisor-client
            relationship is created through access or use of these services.
          </p>
          <p>
            Estimated delivery times, route distances, and delivery tracking
            locations are approximate indicators derived from submitted
            coordinates and external routing calculations. Users remain solely
            responsible for the accuracy, authenticity, and lawful compliance of
            all account details, product listings, tax identifiers, addresses,
            and verification documents submitted.
          </p>
          <p>
            All platform content, interface design, and branding remain the
            property of the project owners. By clicking &ldquo;I AGREE&rdquo;,
            you acknowledge and accept these terms of notice.
          </p>
          <p className="pt-1 text-slate-800">
            Do check out our{" "}
            <a
              href="/terms"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-[#F97316] underline underline-offset-2 hover:text-[#EA580C]"
            >
              Terms of Service
            </a>{" "}
            and{" "}
            <a
              href="/privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-[#F97316] underline underline-offset-2 hover:text-[#EA580C]"
            >
              Privacy Policy
            </a>
            .
          </p>
        </div>

        <div className="mt-6 flex justify-end">
          <button
            ref={agreeButtonRef}
            type="button"
            onClick={handleAgree}
            className="w-full sm:w-auto rounded-xl bg-[#F97316] px-6 py-2.5 text-sm font-semibold tracking-wide text-white shadow-sm transition-colors hover:bg-[#EA580C] focus:outline-none focus:ring-2 focus:ring-[#F97316] focus:ring-offset-2 cursor-pointer"
          >
            I AGREE
          </button>
        </div>
      </div>
    </div>
  );
}
