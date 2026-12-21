<template>
  <article class="legal-doc" data-testid="legal-bot-hltb">
    <p class="legal-meta">Last updated: {{ BOT_POLICIES.hltb.lastUpdated }}</p>
    <p>
      The HowLongToBeat bot tells you how long a game takes to beat. We run it ourselves, on the
      same servers as Orbital. Our
      <router-link to="/legal/privacy">Privacy Policy</router-link> covers everything else,
      including your rights and how to reach us.
    </p>

    <h2>What it gets</h2>
    <p>
      Only what you send it: when you use its commands, it gets the game you typed, your nickname
      and the channel. It doesn't read your other messages.
    </p>

    <h2>Who else sees it</h2>
    <p>
      The bot looks the game up on HowLongToBeat. It sends only the game's name, from our server, so
      HowLongToBeat doesn't learn who asked. Its answer is posted in the channel for everyone there;
      if nothing is found, only you see that.
    </p>

    <h2>What it keeps</h2>
    <p>
      Nothing about you. It remembers recent answers for a few minutes so it doesn't ask
      HowLongToBeat twice. Its answers in the channel stay like any other message.
    </p>
  </article>
</template>

<script setup lang="ts">
import { BOT_POLICIES } from "./bots"
</script>
