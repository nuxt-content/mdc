<script setup lang="ts">
const markdown = '```js\nconst answer = 42\n```'
</script>

<template>
  <MDC :value="markdown" />
</template>
