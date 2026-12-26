<template>
  <article class="legal-doc" data-testid="legal-privacy">
    <p class="legal-meta">Last updated: {{ LEGAL.lastUpdated }}</p>

    <div class="legal-summary" data-testid="legal-privacy-tldr">
      <p><strong>In short</strong></p>
      <ul>
        <li>
          Orbital is a small, free service run by private individuals. No ads, no trackers, no
          third-party analytics. We never sell your data.
        </li>
        <li>
          We keep what you need to use the app: your account, your profile, what you post, the
          devices you sign in on and the calls you join.
        </li>
        <li>Calls are never recorded.</li>
        <li>
          Messages and files are not end-to-end encrypted. The people who run the server could
          access them, and only do so to keep the service running.
        </li>
        <li>
          You can delete your account yourself in Settings → Security. For a copy of your data,
          email <a :href="`mailto:${LEGAL.contactEmail}`">{{ LEGAL.contactEmail }}</a>.
        </li>
      </ul>
    </div>

    <h2>1. Who we are</h2>
    <p>
      This policy covers the Orbital server at
      <a :href="LEGAL.serviceUrl" target="_blank" rel="noopener">{{ serviceHost }}</a>, whether you
      use it in the browser, the desktop app or the Android app. "We" means the people who run that
      server; we are responsible for your data (the data controller). Contact:
      <a :href="`mailto:${LEGAL.contactEmail}`">{{ LEGAL.contactEmail }}</a>.
    </p>
    <p>
      Orbital is open source, so anyone can run their own server. On a server run by someone else,
      that person is responsible for your data and this policy does not apply.
    </p>

    <h2>2. What we collect</h2>
    <ul>
      <li>
        <strong>Your account.</strong> As a guest: only an automatic nickname. With email and
        password: your email address and nickname; the password is stored only in a form that can't
        be turned back into the password. With Google or Discord: your account ID, email, name and
        profile picture from that service. We never see your Google or Discord password.
      </li>
      <li>
        <strong>Your profile.</strong> Nickname, avatar, status, nickname colour, badge and app
        preferences.
      </li>
      <li>
        <strong>Private names.</strong> Names you give other members for yourself. Only you see
        them; they are never shown to the member you renamed or anyone else.
      </li>
      <li>
        <strong>What you post.</strong> Messages, files, reactions, poll votes and edits, plus how
        far you've read in each channel and your notification settings.
      </li>
      <li>
        <strong>Direct messages.</strong> Who you have a direct message with, what you write there,
        and the members you blocked.
      </li>
      <li>
        <strong>Your devices.</strong> For each device you sign in on: the app or browser, IP
        address, and when it was last used. You can see and sign out each one in Settings →
        Security.
      </li>
      <li>
        <strong>Calls.</strong> Which voice room you joined, when, for how long and from what kind
        of device. The audio, video and screen shares themselves pass through our own media server
        live and are never recorded.
      </li>
      <li>
        <strong>Notifications.</strong> If you turn them on, a notification address for your device:
        from Google Firebase in the Android app, or from your browser's push service (Apple, Google,
        Mozilla or Microsoft) in the web app.
      </li>
      <li>
        <strong>Logs you choose to send.</strong> When you press "Send logs", the app log and
        technical details about your device and app version.
      </li>
      <li>
        <strong>Account emails.</strong> A short record of emails we sent you (such as address
        confirmation or password reset), without the links in them.
      </li>
      <li>
        <strong>Bots you make.</strong> In Settings → Developer: each bot's name, avatar,
        description, the links to its own privacy policy and terms, the access it asked for, and
        that you own it. Its token is stored only in a form that can't be turned back into the
        token.
      </li>
      <li>
        <strong>Webhooks you make.</strong> A webhook lets an outside service post into a text
        channel. We store its name, picture, that you made it and when it was last used. Its secret
        address is stored only in a form that can't be turned back into the address. When a message
        it posts links pictures from other websites, our server downloads copies, so viewers never
        contact those sites.
      </li>
      <li>
        <strong>Themes you share.</strong> Themes you submit to the gallery, the images you upload
        for them, and copies of any images from other websites that a theme uses (our server
        downloads them when you submit, so viewers never contact those sites). Themes you only keep
        for yourself stay on your device.
      </li>
    </ul>
    <p>
      Your online status (online, away, on mobile) is shown to others while you're connected, but no
      history of it is kept.
    </p>
    <p>
      Orbital asks for your microphone, camera and (on Android) photos only when you use a feature
      that needs them, and you can withdraw that permission in your device settings at any time.
      Photos on your phone stay on your phone unless you attach them to a message.
    </p>
    <p>
      To let you search images by what's in them, our server analyses the images you upload. This
      happens on our own server; your files are not sent to any outside AI service.
    </p>

    <h2>3. Why we use it</h2>
    <p>Only to run Orbital:</p>
    <ul>
      <li>to create your account and keep it secure;</li>
      <li>to deliver your calls, messages and notifications;</li>
      <li>to show your profile and messages to other members;</li>
      <li>to prevent abuse and fix problems.</li>
    </ul>
    <p>
      Under the GDPR and similar laws, we do this because it's needed to provide the service you
      signed up for, because we have a legitimate interest in keeping it secure and working (call
      history and usage statistics included), or because you agreed to it (notifications and logs
      you send). You can withdraw your agreement at any time without losing your account.
    </p>

    <h2>4. Who else can see it</h2>
    <ul>
      <li>
        <strong>Other members</strong> see your profile, status and what you post in channels they
        can access. Treat anything posted in a shared channel as visible to everyone in it. In an
        anonymous poll, they see only the totals.
      </li>
      <li>
        <strong>Direct messages</strong> can be read in the app only by the two people in them. No
        other member and no administrator can open them, search them or see their files. A member
        you blocked isn't told about it; they just can't send you direct messages any more.
      </li>
      <li>
        <strong>Members who look after the server</strong> can delete content and messages in the
        channels they can see, and remove people from calls, depending on the permissions they were
        given.
      </li>
      <li>
        <strong>Bots</strong> are programs run by members, or by people they work with, outside our
        servers. We check each bot, and what it may do, before it can join. A bot receives a message
        only when it's addressed to it: you mention the bot or its role, reply to its message with
        the reply ping on, or write to it in a direct message. It then gets that message, with any
        file details, and your member ID, nickname and avatar. When you run one of a bot's slash
        commands, the bot gets the command, what you filled in for it and the channel, with the same
        details about you. The same goes when you click a button on a bot's message (the bot learns
        which one) or send a form it showed you (it gets what you typed). Like a member, a bot can
        also open a message in a channel it can see if it knows the message, and look up members'
        public profiles. If we allow it, a bot can also learn when you join or leave a voice room it
        can see, and get the member list (member IDs, nicknames, avatars and roles) with changes to
        it. A bot we let into voice can join a voice room and play audio or video there; it shows in
        the room's member list like anyone. Only a bot we also let listen hears the room: while it's
        in a voice room, it receives the voices and streams of everyone there. What a bot's operator
        does with this is covered by the bot's own privacy policy, linked from its profile; we don't
        control it. <strong>Official bots</strong> are the exception: we run them on our own
        servers. Each has its own short privacy policy, linked from its profile.
      </li>
      <li>
        <strong>Shared themes</strong> that contain custom code are checked by members we trust with
        it before they appear in the gallery; once approved, every member can see and use them, with
        your nickname as the author.
      </li>
      <li>
        <strong>The people who run the server</strong> can see account details, logs you sent and
        usage totals, and can delete accounts. They have technical access to everything on the
        server, and use it only to run and protect Orbital or when the law requires it.
      </li>
    </ul>
    <p>A few outside companies are involved in specific features:</p>
    <ul>
      <li><strong>Google or Discord</strong>, if you sign in with them.</li>
      <li>
        <strong>Google Firebase</strong>, to deliver notifications to the Android app. A
        notification carries a preview of the message and, when it has a picture, a link to a small
        copy of the picture that stops working after 15 minutes.
      </li>
      <li>
        <strong>Your browser's push service</strong> (Apple, Google, Mozilla or Microsoft, depending
        on the browser), to deliver notifications to the web app if you turn them on. The
        notification is encrypted for your browser, so the push service can't read it.
      </li>
      <li>
        <strong>Our email provider</strong>, to deliver account emails (it sees your email address,
        nickname and the email itself).
      </li>
      <li>
        <strong>Klipy or Giphy</strong>, which receive your GIF searches and serve the GIFs shown in
        chat.
      </li>
      <li><strong>YouTube</strong>, which serves a video only after you press play.</li>
    </ul>
    <p>
      GIFs and YouTube videos load straight from those companies to your device, so they see your IP
      address and basic browser details. Link previews work the other way: our server visits the
      linked site, so the site sees our server, not you.
    </p>
    <p>
      Everything else (the app, database, file storage, search, media server) runs on servers we
      manage ourselves. The companies above may handle data outside the EU, including in the United
      States, under their own privacy policies and safeguards.
    </p>
    <p>We never sell your data or share it with advertisers or data brokers.</p>

    <h2>5. Cookies and data on your device</h2>
    <p>
      We use one short-lived cookie, only while you sign in with Google or Discord, to protect that
      sign-in. No advertising or tracking cookies.
    </p>
    <p>
      The app keeps your sign-in and a copy of recent chats on your device so it starts fast and
      works offline. This copy is deleted when you sign out.
    </p>

    <h2>6. How long we keep it</h2>
    <ul>
      <li>
        <strong>Account, profile and call history:</strong> until your account is deleted. Guest
        accounts stay until we delete them or you ask us to.
      </li>
      <li><strong>Messages and files:</strong> until they or their channel are deleted.</li>
      <li>
        <strong>Shared themes:</strong> until you remove them from the gallery or delete your
        account. Members who already use a theme keep their copy on their device.
      </li>
      <li>
        <strong>Theme images:</strong> until you delete your account. Once you have 50, each new one
        replaces your oldest image that no shared theme uses.
      </li>
      <li>
        <strong>Direct messages:</strong> until their author deletes them. They stay for the other
        person after one of you deletes the account.
      </li>
      <li>
        <strong>Bots:</strong> until their owner deletes them or their own account. Their messages
        stay, like a deleted member's. What a bot received is kept by its operator under the bot's
        own privacy policy.
      </li>
      <li>
        <strong>Webhooks:</strong> until someone who manages the channel's webhooks deletes them, or
        the channel is deleted. If you delete your account, the webhook stays, but no longer says
        who made it. Messages a webhook posted stay, with the name and picture they were posted
        under.
      </li>
      <li>
        <strong>Blocked members:</strong> until you unblock them or either account is deleted.
      </li>
      <li>
        <strong>Private names:</strong> until you remove them, or until your account or the renamed
        member's account is deleted.
      </li>
      <li>
        <strong>Signed-in devices:</strong> removed when you sign out; expired ones may stay in our
        records for a while.
      </li>
      <li><strong>Logs you send:</strong> usually deleted within about a week.</li>
      <li><strong>Account email records:</strong> 30 days.</li>
      <li>
        <strong>Notification addresses:</strong> until you sign out or turn notifications off.
      </li>
      <li>
        <strong>Backups:</strong> deleted data can stay in backups until they are overwritten.
      </li>
    </ul>
    <p>
      When you delete your account, we delete your profile, email, devices, settings, logs and every
      file you uploaded. Your messages, reactions and poll votes stay for other members, shown as
      written by "Deleted user". The same goes for your direct messages: the other person keeps the
      conversation. Call history is kept for usage statistics but no longer linked to you. If you
      want your messages gone too, delete them first or ask us.
    </p>

    <h2>7. Your rights</h2>
    <p>
      You can change your profile, notification settings and signed-in devices in the app at any
      time.
    </p>
    <p id="delete-account">
      You can delete your account yourself in Settings → Security → Delete account. To get a copy of
      your data, correct or delete it, or object to how we use it, email
      <a :href="`mailto:${LEGAL.contactEmail}`">{{ LEGAL.contactEmail }}</a> from the address on
      your account, or tell us your nickname. We answer within one month.
    </p>
    <p>You can also complain to your local data protection authority.</p>

    <h2>8. Security</h2>
    <p>
      All connections are encrypted, passwords are never stored in readable form, and only the
      people who run the server can access it. Messages and files, direct messages included, are not
      end-to-end encrypted, so don't post anything you wouldn't want the server operators to see.
      Please use a password you don't use anywhere else.
    </p>

    <h2>9. Children</h2>
    <p>
      Orbital is not meant for anyone under {{ LEGAL.minimumAge }}. If you believe a child has an
      account, tell us and we will delete it.
    </p>

    <h2>10. Changes</h2>
    <p>
      If we change this policy in a way that matters, we'll tell you in the app before it takes
      effect. The date at the top shows the current version.
    </p>

    <h2>11. Contact</h2>
    <p>
      <a :href="`mailto:${LEGAL.contactEmail}`">{{ LEGAL.contactEmail }}</a>
    </p>
  </article>
</template>

<script setup lang="ts">
import { LEGAL } from "./legalInfo"

const serviceHost = new URL(LEGAL.serviceUrl).host
</script>
