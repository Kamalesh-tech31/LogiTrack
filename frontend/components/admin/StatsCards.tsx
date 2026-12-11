"use client";

import { Users, Clock3, CheckCircle2, XCircle } from "lucide-react";

interface StatsProps {
  totalUsers: number;
  pendingUsers: number;
  approvedUsers: number;
  rejectedUsers: number;
}

export default function StatsCards({
  totalUsers,
  pendingUsers,
  approvedUsers,
  rejectedUsers,
}: StatsProps) {
  const cards = [
    {
      title: "Total Owners & Drivers",
      value: totalUsers,
      icon: Users,
      iconColor: "text-[#F97316]",
      badgeBg: "bg-[#F97316]/15",
      badgeBorder: "border-[#F97316]/40",
      subtext: "Business owners & delivery agents",
    },
    {
      title: "Pending Verifications",
      value: pendingUsers,
      icon: Clock3,
      iconColor: "text-yellow-400",
      badgeBg: "bg-yellow-500/10",
      badgeBorder: "border-yellow-500/30",
      subtext: "Owners & drivers awaiting KYC",
    },
    {
      title: "Approved Accounts",
      value: approvedUsers,
      icon: CheckCircle2,
      iconColor: "text-green-400",
      badgeBg: "bg-green-500/10",
      badgeBorder: "border-green-500/30",
      subtext: "Verified owners & drivers",
    },
    {
      title: "Rejected Registrations",
      value: rejectedUsers,
      icon: XCircle,
      iconColor: "text-red-400",
      badgeBg: "bg-red-500/10",
      badgeBorder: "border-red-500/30",
      subtext: "Denied owner & driver applications",
    },
  ];

  return (
    <div className="grid lg:grid-cols-4 md:grid-cols-2 gap-6">
      {cards.map((card) => {
        const Icon = card.icon;

        return (
          <div
            key={card.title}
            className="min-w-0 bg-[#1A1B1E] border border-[#2A2B30] rounded-3xl p-6 hover:border-[#F97316] transition-all duration-300 shadow-lg"
          >
            <div className="flex items-center justify-between gap-3 min-w-0">
              <div className="min-w-0">
                <p className="text-[#A1A1AA] text-sm font-medium break-words">
                  {card.title}
                </p>
                <h2 className="text-3xl font-bold text-[#F4F4F5] mt-3">
                  {card.value}
                </h2>
              </div>

              <div
                className={`w-14 h-14 shrink-0 rounded-2xl ${card.badgeBg} border ${card.badgeBorder} flex items-center justify-center ${card.iconColor}`}
              >
                <Icon size={26} />
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-[#2A2B30]/60">
              <span className="text-[#A1A1AA] text-xs font-medium break-words">
                {card.subtext}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}