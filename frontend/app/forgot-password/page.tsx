"use client";
import Link from "next/link";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";

export default function ForgotPasswordPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md border-none shadow-lg">
        <CardHeader className="space-y-4 text-center">
          <CardTitle className="text-2xl font-bold">Password Reset Unavailable</CardTitle>
          <CardDescription className="mt-2">
            Self-service password reset emails are not currently available on this platform.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground text-center">
            If you are already signed in as a Customer, you can update your password from{" "}
            <Link href="/customer/profile" className="font-medium text-primary hover:underline">
              Profile Settings
            </Link>
            . Otherwise, contact an administrator for assistance.
          </p>
          <Link
            href="/login"
            className="block w-full rounded-xl bg-[#F97316] px-6 py-3 text-center text-sm font-medium text-white shadow-sm shadow-orange-950/20 hover:bg-[#EA580C] transition"
          >
            Return to Sign In
          </Link>
          <p className="mt-4 text-center text-sm text-muted-foreground">
            Remembered your password?{" "}
            <Link
              href="/login"
              className="font-medium text-primary hover:underline"
            >
              Sign in
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
