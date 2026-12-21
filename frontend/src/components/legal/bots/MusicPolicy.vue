<template>
  <article class="legal-doc" data-testid="legal-bot-music">
    <p class="legal-meta">Last updated: {{ BOT_POLICIES.music.lastUpdated }}</p>
    <p>
      The music bot plays music in voice rooms. We run it ourselves, on the same servers as Orbital.
      Our <router-link to="/legal/privacy">Privacy Policy</router-link> covers everything else,
      including your rights and how to reach us.
    </p>

    <h2>What it gets</h2>
    <ul>
      <li>
        What you send it: when you use its commands, it gets what you asked to play, your nickname
        and the channel. It doesn't read your other messages.
      </li>
      <li>Who is in which voice room, so it can join yours and leave when everyone has gone.</li>
    </ul>
    <p>It never hears the voice room: it only plays.</p>

    <h2>Who else sees it</h2>
    <p>
      To find and play a song, the bot sends what you asked for to YouTube as a search, or a link
      you gave it to the site it points to (such as YouTube or SoundCloud). These requests come from
      our server, so those sites don't learn who asked. YouTube playback also relies on a helper
      service run by someone else, which never gets your search or anything about you.
    </p>
    <p>
      While someone watches the bot's screen share, it shows the song's lyrics. To find them, it
      sends the song's title and artist to Deezer and LRCLIB, and for a YouTube song asks YouTube
      for its captions. These requests also come from our server and say nothing about who asked for
      the song or who is watching.
    </p>
    <p>
      It posts what it is playing, with your nickname, in the channel where you asked. Errors are
      shown only to you.
    </p>

    <h2>What it keeps</h2>
    <p>
      The list of songs to play, with who asked for each, only while it plays. When it leaves the
      voice room, the list is gone. Its messages in the channel stay like any other message.
    </p>
  </article>
</template>

<script setup lang="ts">
import { BOT_POLICIES } from "./bots"
</script>
