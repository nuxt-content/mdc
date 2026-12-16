<script setup lang="ts">
// Spreads object props onto elements like Nuxt UI's `ProseBadge` / `UAvatar` do
defineProps<{ avatar?: Record<string, any>, items?: Record<string, any>[] }>()
</script>

<template>
  <span class="spread-avatar">
    <img
      v-if="avatar"
      v-bind="avatar"
    >
    <a
      v-for="(item, index) in items"
      :key="index"
      v-bind="item"
    >item</a>
  </span>
</template>
