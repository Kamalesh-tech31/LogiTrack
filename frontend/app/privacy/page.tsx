import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";

export default function PrivacyPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4 py-10">
      <Card className="w-full max-w-3xl border border-border shadow-lg">
        <CardHeader className="space-y-3 border-b border-border/60 pb-6 text-center sm:text-left">
          <CardTitle className="font-serif text-3xl font-bold tracking-tight">
            Privacy Policy
          </CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            Last updated: December 10, 2026
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6 pt-6 text-sm leading-6 text-muted-foreground">
          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-foreground">
              1. Information We Collect
            </h2>
            <p>
              LogiTrack collects only the information you submit when creating an
              account, updating a profile, managing catalog items, placing
              orders, or completing deliveries:
            </p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                <strong className="text-foreground">Account Details:</strong>{" "}
                Full name, email address, phone number, account role, and hashed
                password.
              </li>
              <li>
                <strong className="text-foreground">
                  Addresses &amp; Business Details:
                </strong>{" "}
                Saved customer default addresses, delivery addresses, warehouse
                or shop addresses with map coordinates, business name, and GST
                identification numbers submitted by Business Owners.
              </li>
              <li>
                <strong className="text-foreground">
                  Verification Documents:
                </strong>{" "}
                KYC files uploaded by Business Owners and Delivery Agents (such
                as identity, driving license, tax, or shop documents) and
                product images uploaded by Business Owners.
              </li>
              <li>
                <strong className="text-foreground">
                  Delivery Location Pings:
                </strong>{" "}
                GPS coordinates, accuracy, speed, and heading sent by Delivery
                Agents while claiming or updating active deliveries.
              </li>
              <li>
                <strong className="text-foreground">Order History:</strong>{" "}
                Ordered items, pricing totals, pickup and delivery addresses,
                delivery milestones, and cancellation timestamps or reasons.
              </li>
              <li>
                <strong className="text-foreground">Browser Storage:</strong>{" "}
                Authentication tokens, role/profile preferences, shopping cart
                contents, last known driver map position, and disclaimer
                acceptance state in browser storage.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-foreground">
              2. How We Use Information
            </h2>
            <p>
              We use collected data to verify Gmail addresses with one-time
              passcodes, authenticate portal sessions, support administrative
              KYC review, process orders and stock reservations, calculate route
              distances, track deliveries between pickup and drop-off points,
              and verify customer delivery handovers via one-time codes.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-foreground">
              3. How Information Is Processed
            </h2>
            <p>
              LogiTrack relies on infrastructure and external service providers to
              operate core platform functions:
            </p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                Web application hosting, backend API runtime hosting, and
                production traffic telemetry.
              </li>
              <li>Managed database storage for accounts, orders, and logs.</li>
              <li>
                Third-party cloud file and image storage providers. Uploaded
                verification documents and product images are hosted through an
                external third-party storage provider and stored as URL
                references on your account or catalog records.
              </li>
              <li>
                Transactional email delivery services for registration passcodes,
                account approval or rejection notices, and delivery handover
                codes.
              </li>
              <li>
                External geocoding, map tile, and road-routing services used for
                address search and route estimation.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-foreground">
              4. Retention and Account Deletion
            </h2>
            <p>
              Notifications expire automatically after 24 hours, and verification
              OTP records expire according to configured time-to-live limits.
              When you deactivate and delete your account through account
              settings, LogiTrack disables login access, sets your account
              inactive, replaces your login email with an anonymized placeholder,
              deactivates Business Owner product listings, and cancels eligible
              open orders while unassigning active driver tasks.
            </p>
            <p>
              Existing order history and stored document URL references remain
              retained in the database for operational audit integrity, and files
              previously uploaded to the third-party storage provider are not
              automatically purged upon deactivation.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-foreground">
              5. Security Measures
            </h2>
            <p>
              LogiTrack hashes passwords and one-time passcodes before database
              storage, protects endpoints with rate limiting and security HTTP
              headers, enforces token authentication and role-based access checks
              across API routes, validates uploaded files by inspecting file
              signatures and size limits, and restricts unapproved accounts
              exclusively to polling their own account status endpoint while
              blocking portal APIs.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-foreground">
              6. Your Rights and Controls
            </h2>
            <p>
              Signed-in users may view their profile and verification status,
              update allowed personal or business details, replace verification
              documents (subject to administrative re-review for Business Owners
              and Delivery Agents), update their password, or delete their
              account from within their role profile page or sidebar controls.
            </p>
          </section>

          <section className="space-y-2 border-t border-border/60 pt-4">
            <h2 className="text-lg font-semibold text-foreground">
              7. Contact Information
            </h2>
            <p>
              For privacy inquiries or requests, contact{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 text-foreground">
                support@your-domain.example
              </code>{" "}
              (operator placeholder — replace with your official support email
              before production launch).
            </p>
          </section>
        </CardContent>
      </Card>
    </div>
  );
}
