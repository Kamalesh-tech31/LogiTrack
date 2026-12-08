import Link from "next/link"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"

export default function PrivacyPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4 py-10">
      <Card className="w-full max-w-3xl border border-border shadow-lg">
        <CardHeader className="space-y-4 text-center">
          <CardTitle className="text-3xl font-bold">Privacy Policy</CardTitle>
          <CardDescription className="mx-auto max-w-2xl text-base text-muted-foreground">
            Transparent summary of what data LogiTrack collects, how it is stored, and which third-party services are used.
          </CardDescription>
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-left text-xs leading-5 text-amber-200">
            <p className="font-semibold">Academic / Student Project Notice</p>
            <p className="mt-1">
              This is a student demonstration project, and this Privacy Policy text is provided for transparency only — it is not legal advice. Do not upload real government ID documents or real payment details.
            </p>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          <section className="space-y-3">
            <h2 className="text-xl font-semibold">Data Collected</h2>
            <p className="text-sm leading-6 text-muted-foreground">
              LogiTrack stores only the account, operational, and order details submitted through the application:
            </p>
            <ul className="list-disc space-y-2 pl-5 text-sm leading-6 text-muted-foreground">
              <li>
                <strong className="text-foreground">Account Credentials &amp; Role:</strong> Your Gmail registration email, cryptographically hashed password, full name, and account role (<code className="text-foreground">Customer</code>, <code className="text-foreground">Business Owner</code>, <code className="text-foreground">Delivery Agent</code>, or <code className="text-foreground">Admin</code>).
              </li>
              <li>
                <strong className="text-foreground">Business Owner Verification &amp; Location Details:</strong> Business name (<code className="text-foreground">businessName</code>), GSTIN (<code className="text-foreground">gstNumber</code>), warehouse pickup location (<code className="text-foreground">warehouseAddress</code> coordinates and street/city/state/postal address), and uploaded verification files (<code className="text-foreground">gstCertificate</code> and <code className="text-foreground">shopLicense</code>).
              </li>
              <li>
                <strong className="text-foreground">Delivery Agent Verification Details:</strong> Uploaded identity and licensing files (<code className="text-foreground">aadhaar</code> and <code className="text-foreground">drivingLicense</code>) submitted during registration.
              </li>
              <li>
                <strong className="text-foreground">Customer Order &amp; Contact Information:</strong> Delivery addresses, contact details, and order line items associated with your orders.
              </li>
              <li>
                <strong className="text-foreground">Live Driver GPS Telemetry:</strong> While fulfilling active orders, Delivery Agent location telemetry (<code className="text-foreground">latitude</code>, <code className="text-foreground">longitude</code>, <code className="text-foreground">speed</code>, <code className="text-foreground">heading</code>, and <code className="text-foreground">accuracy</code>) is transmitted for live shipment tracking.
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-semibold">How Your Data Is Used</h2>
            <p className="text-sm leading-6 text-muted-foreground">
              Collected data is used to authenticate users via email OTP and JWT tokens, verify Business Owner and Delivery Agent accounts prior to approval, route and dispatch deliveries, render live shipment progress, and confirm order handover with one-time passcodes.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-semibold">Third-Party Services &amp; Browser Storage</h2>
            <ul className="list-disc space-y-2 pl-5 text-sm leading-6 text-muted-foreground">
              <li>
                <strong className="text-foreground">Cloudinary:</strong> Stores uploaded KYC verification documents and product images.
              </li>
              <li>
                <strong className="text-foreground">Brevo SMTP (and Gmail fallback):</strong> Delivers transactional verification OTP emails, account approval/rejection updates, and delivery handover OTP emails.
              </li>
              <li>
                <strong className="text-foreground">Geoapify &amp; OpenStreetMap (Nominatim, OSM map tiles, and OSRM):</strong> Provides address autocomplete/geocoding, interactive map rendering, and delivery route/distance estimation.
              </li>
              <li>
                <strong className="text-foreground">Browser <code className="text-foreground">localStorage</code>:</strong> Stores your authentication JWT token, basic user profile info (<code className="text-foreground">userId</code>, <code className="text-foreground">userName</code>, <code className="text-foreground">userEmail</code>, <code className="text-foreground">userRole</code>), and customer shopping cart (<code className="text-foreground">cart</code>).
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-xl font-semibold">Account Controls &amp; Deletion Behavior</h2>
            <p className="text-sm leading-6 text-muted-foreground">
              LogiTrack does not include a separate in-app privacy settings dashboard. Customers can update their profile and saved address details, change their password, or delete (deactivate) their account from{" "}
              <Link href="/customer/profile" className="text-primary underline underline-offset-2">
                /customer/profile
              </Link>
              .
            </p>
            <p className="text-sm leading-6 text-muted-foreground">
              Deactivating an account disables sign-in and anonymizes your account email address in the database, while historical order and KYC references remain retained in the database; no automated purge of files stored on Cloudinary is executed upon deactivation.
            </p>
          </section>

          <p className="border-t border-border pt-4 text-xs leading-5 text-muted-foreground">
            This is a student demonstration project, and this Privacy Policy text is provided for transparency only — it is not legal advice. Also review our{" "}
            <Link href="/terms" className="text-primary underline underline-offset-2">
              Terms of Service
            </Link>
            .
          </p>

          <div className="flex flex-wrap items-center justify-end gap-3">
            <Link href="/">
              <Button variant="outline">Back to Home</Button>
            </Link>
            <Link href="/register">
              <Button>Back to Register</Button>
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
