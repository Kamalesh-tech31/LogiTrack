import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";

export default function TermsPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4 py-10">
      <Card className="w-full max-w-3xl border border-border shadow-lg">
        <CardHeader className="space-y-3 border-b border-border/60 pb-6 text-center sm:text-left">
          <CardTitle className="font-serif text-3xl font-bold tracking-tight">
            Terms of Service
          </CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            Last updated: December 10, 2026
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6 pt-6 text-sm leading-6 text-muted-foreground">
          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-foreground">
              1. Acceptable Use
            </h2>
            <p>
              By accessing or using LogiTrack, you agree to use the platform
              strictly for lawful logistics, storefront catalog management,
              order fulfillment, and delivery coordination. You may not attempt
              to bypass authentication controls, rate limits, file validation,
              or role-based permissions, or upload false or unauthorized
              records.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-foreground">
              2. Accounts, Roles, and Verification Review
            </h2>
            <p>
              LogiTrack supports four roles: Customer, Business Owner, Delivery
              Agent, and Admin. Registration requires verifying a Gmail address
              via a one-time passcode. Customer accounts activate immediately
              upon registration. Business Owner and Delivery Agent accounts
              remain in pending status until reviewed and approved by an Admin
              based on submitted business details, shop location, and uploaded
              verification documents.
            </p>
            <p>
              If an approved Business Owner or Delivery Agent later updates
              verification documents, GST number, or shop location, the account
              returns to pending status for administrative re-review before
              portal access resumes.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-foreground">
              3. Orders and Cancellation Rules
            </h2>
            <p>
              Customers may place orders for active in-stock products using valid
              delivery address coordinates. Inventory stock is reserved at order
              creation and restored if an order fails validation or save checks.
              A Customer may cancel an order only while its status is pending and
              it has not been claimed by or assigned to a Delivery Agent.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-foreground">
              4. Delivery Handover Verification
            </h2>
            <p>
              Assigned Delivery Agents update fulfillment milestones (pickup
              arrival, customer arrival, and live delivery coordinates) and
              complete final handover by verifying the six-digit delivery
              one-time code sent to the Customer&apos;s email address.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-foreground">
              5. Business Owner Catalog and Pricing Responsibility
            </h2>
            <p>
              Business Owners are solely responsible for the accuracy of their
              product names, descriptions, pricing, tax identifiers, warehouse
              pickup location, and available stock quantities managed through
              their Owner portal and Inventory controls.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-foreground">
              6. Account Rejection, Suspension, and Deletion
            </h2>
            <p>
              Administrators may reject pending or non-compliant Business Owner
              and Delivery Agent applications and record a rejection reason.
              Users may deactivate their own accounts at any time through
              in-app account deletion controls; deactivating an account ends
              portal access, cancels eligible open orders according to order
              lifecycle rules, and anonymizes the account login email.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-foreground">
              7. Limitation of Liability
            </h2>
            <p>
              LogiTrack is provided on an &ldquo;as is&rdquo; and &ldquo;as
              available&rdquo; basis. Estimated delivery times, route distances,
              analytics totals, and tracking positions are operational estimates
              and are not guaranteed to be uninterrupted or error-free. To the
              maximum extent permitted by applicable law, the platform
              operators disclaim all implied warranties and shall not be liable
              for any indirect, incidental, special, or consequential damages
              arising out of platform use.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-foreground">
              8. Changes to These Terms
            </h2>
            <p>
              We may revise these Terms of Service from time to time. The
              updated version will be posted on this page with a revised
              &ldquo;Last updated&rdquo; date. Continued use of LogiTrack after
              changes take effect constitutes acceptance of the updated Terms.
            </p>
          </section>

          <section className="space-y-2 border-t border-border/60 pt-4">
            <h2 className="text-lg font-semibold text-foreground">
              9. Contact Information
            </h2>
            <p>
              For questions about these Terms of Service, contact{" "}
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
