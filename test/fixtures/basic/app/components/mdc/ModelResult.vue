<script setup lang="ts">
// Shows the document data and what a prototype lookup resolves to, plus props bound from the document
defineProps<{ runtime?: Record<string, any>, url?: any, a?: any, b?: any }>()

const polluted = 'innerHTML' in Object.prototype || 'innerHTML' in ({} as any) || 'polluted' in Object.prototype.toString
</script>

<template>
  <span
    class="model-result"
    :data-polluted="polluted"
    :data-title="runtime?.title"
    :data-user-name="runtime?.user?.name"
    :data-url="url"
    :data-a-type="typeof a"
    :data-a="a"
    :data-b-type="typeof b"
    :data-b="b"
  />
</template>
