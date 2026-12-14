import type { Metadata } from 'next';
import Link from 'next/link';
import { mktContainer, mktSerifTitle } from '@/lib/marketing';
import { siteName, siteUrl } from '@/lib/seo';

const canonical = new URL('/privacy', siteUrl);

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: `How the ${siteName} web application and Chrome extension collect, use, and protect information.`,
  alternates: { canonical },
  robots: { index: true, follow: true },
};

export default function PrivacyPage() {
  return (
    <div className={`${mktContainer} py-16 text-sm text-neutral-800`}>
      <header>
        <p className="font-sans text-xs font-medium uppercase tracking-wide text-neutral-500">
          Legal
        </p>
        <h1 className={`${mktSerifTitle} mt-1 text-2xl sm:text-3xl`}>Privacy Policy</h1>
        <p className="mt-2 font-sans text-neutral-600">
          Last updated: <time dateTime="2026-12-15">December 15, 2026</time>
        </p>
      </header>

      <div className="mt-10 max-w-none space-y-10 font-sans [&_h2]:scroll-mt-24 [&_h2]:font-semibold [&_h2]:text-neutral-900 [&_h2]:first:mt-0 [&_p]:leading-relaxed [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5 [&_li]:leading-relaxed">
        <section>
          <h2 id="overview">Overview</h2>
          <p>
            This Privacy Policy describes how {siteName} (&quot;we,&quot; &quot;us,&quot; or
            &quot;our&quot;) collects, uses, shares, and protects information when you use the{' '}
            {siteName} web application at{` `}
            <a className="underline underline-offset-4 hover:text-neutral-950" href={siteUrl}>
              {siteUrl.replace(/\/$/, '')}
            </a>{' '}
            (the &quot;Service&quot;) and when you use the official {siteName} browser extension for
            Google Chrome (the &quot;Extension&quot;). If you do not agree with these practices,
            please do not use the Service or the Extension.
          </p>
        </section>

        <section>
          <h2 id="who">Who this applies to</h2>
          <p>
            This policy applies to end users of the Service and the Extension, including users who
            join or manage workspaces in {siteName}.
          </p>
        </section>

        <section>
          <h2 id="collect">Information we process</h2>
          <p>
            Depending on how you use {siteName}, we may process the categories below. Not every
            category applies to every user.
          </p>
          <ul>
            <li>
              <strong>Account / profile information.</strong> When you create or use an account, we
              may process identifiers such as your name and email address, along with workspace
              membership and similar account metadata needed to operate a multi-user product.
            </li>
            <li>
              <strong>Authentication and security information.</strong> We issue and validate
              credentials (for example, session tokens) so you can stay signed in and so our servers
              can authorize requests. Your devices may store such credentials locally (including
              within the Extension) to reduce repeated sign-ins.
            </li>
            <li>
              <strong>Meeting recordings and related media.</strong> When you choose to record, the
              Extension may capture audio and/or video from your selected capture source (such as a
              browser tab or a user-selected desktop surface) and transmit that content to{' '}
              {siteName} for upload, storage, processing, and playback in the Service. Recordings
              and derived outputs (such as transcripts) may contain spoken content and other audio
              material from your calls, depending on what is captured.
            </li>
            <li>
              <strong>Metadata related to recordings.</strong> We may process metadata needed to
              operate the product, such as timestamps, technical recording parameters, identifiers
              for the recording, and related status information.
            </li>
            <li>
              <strong>Network / technical data.</strong> Like most hosted services, our servers and
              infrastructure providers may automatically receive technical information from your
              browser or Extension when you make network requests. This can include IP address,
              request timestamps, diagnostic logs, and similar technical data used for security,
              reliability, and troubleshooting.
            </li>
            <li>
              <strong>Settings and preferences.</strong> We may process preferences you configure in
              the Service (for example, workspace settings related to recording workflows or
              notifications).
            </li>
          </ul>
        </section>

        <section>
          <h2 id="sources">Sources of information</h2>
          <p>We collect information:</p>
          <ul>
            <li>
              <strong>Directly from you</strong> when you register, sign in, configure settings, or
              use recording features.
            </li>
            <li>
              <strong>From your device</strong> when the Extension captures media you choose to
              record and when the Extension stores locally persisted session/configuration values
              needed to function.
            </li>
            <li>
              <strong>Automatically</strong> when you interact with our servers and when we maintain
              logs for security and reliability.
            </li>
          </ul>
        </section>

        <section>
          <h2 id="purposes">How we use information</h2>
          <p>We use information to:</p>
          <ul>
            <li>
              Provide, maintain, and improve the Service and Extension (including upload,
              processing, and playback).
            </li>
            <li>Authenticate users, authorize requests, and secure accounts.</li>
            <li>Operate workspace features you choose to use.</li>
            <li>Detect, prevent, and address fraud, abuse, and security issues.</li>
            <li>Comply with law and enforce our terms.</li>
            <li>Provide support and respond to requests.</li>
          </ul>
        </section>

        <section>
          <h2 id="local-storage">Local storage in the Extension</h2>
          <p>
            The Extension uses Chrome&apos;s extension storage to keep limited values on your
            device, such as session information after you sign in through the Service and small
            configuration values needed to operate capture features. This storage is scoped to the
            Extension and is not readable by normal websites.
          </p>
        </section>

        <section>
          <h2 id="google-calendar">Google Calendar</h2>
          <p>
            If you connect Google Calendar, then each time you start a recording Paper reads the
            events on your primary calendar from an hour before to an hour after, to find the meeting
            you are recording. From that one event, Paper keeps the title and the attendee list
            (names, email addresses, whether each person accepted, and who organized it), stored
            with that recording. Other events are not kept. Paper also stores your Google account
            email address and an encrypted token to read your calendar.
          </p>
          <p>
            The event title becomes the recording&apos;s title unless you typed one, and you can change
            it like any other title. The attendee list is shown on the recording to you and to members
            of your workspace who can open it. Paper never invites or emails the attendees, and uses
            your calendar data for nothing else: it is not used for advertising or to train AI models,
            not sold, and not shared with anyone except the service providers that run Paper. You can
            disconnect at any time in Settings → Integrations, which revokes Paper&apos;s access with
            Google and deletes the token. Event details already saved with a recording are deleted
            with that recording.
          </p>
          <p>
            Paper&apos;s use and transfer of information received from Google APIs adheres to the{' '}
            <a
              className="underline underline-offset-4 hover:text-neutral-950"
              href="https://developers.google.com/terms/api-services-user-data-policy"
            >
              Google API Services User Data Policy
            </a>
            , including the Limited Use requirements.
          </p>
        </section>

        <section>
          <h2 id="sharing">Service providers</h2>
          <p>
            We use third-party service providers to host infrastructure, process media, generate
            transcripts, and provide product features (including AI-assisted features offered
            through the Service). Providers may process information on our behalf according to
            contractual safeguards appropriate to the services they provide.
          </p>
        </section>

        <section>
          <h2 id="retention">Data retention</h2>
          <p>
            We retain information for as long as needed to provide the Service, comply with legal
            obligations, resolve disputes, and enforce our agreements. Retention for recordings and
            transcripts may also be influenced by workspace controls and product features available
            to your account.
          </p>
        </section>

        <section>
          <h2 id="security">Security</h2>
          <p>
            We use administrative, technical, and organizational measures designed to protect
            information. No method of transmission or storage is completely secure; we cannot
            guarantee absolute security.
          </p>
        </section>

        <section>
          <h2 id="children">Children</h2>
          <p>
            The Service is not intended for children under 13 (or the age required by applicable law
            in your jurisdiction), and we do not knowingly collect personal information from
            children in that group.
          </p>
        </section>

        <section>
          <h2 id="international">International users</h2>
          <p>
            If you access the Service from other regions, your information may be processed in
            countries other than where you live, including countries that may have different data
            protection rules than your country.
          </p>
        </section>

        <section>
          <h2 id="rights">Your choices and rights</h2>
          <p>
            Depending on your location, you may have privacy rights regarding access, correction,
            deletion, objection, restriction, or portability. You may also be able to control
            certain settings within the Service. To submit a privacy request, contact us using the
            support or account contact methods made available within the Service for your workspace
            or organization.
          </p>
        </section>

        <section>
          <h2 id="changes">Changes to this policy</h2>
          <p>
            We may update this Privacy Policy from time to time. When we do, we will revise the
            &quot;Last updated&quot; date above. If changes are material, we will take additional
            steps as required by applicable law.
          </p>
        </section>

        <section>
          <h2 id="contact">Contact</h2>
          <p>
            Questions about this policy can be directed through the contact or support options made
            available within the Service.
          </p>
        </section>
      </div>

      <p className="mt-12 font-sans text-center text-neutral-600">
        <Link className="underline-offset-4 hover:text-neutral-950 hover:underline" href="/">
          ← Home
        </Link>
      </p>
    </div>
  );
}
