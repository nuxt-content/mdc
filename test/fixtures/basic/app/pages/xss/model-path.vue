<template>
  <div id="model-path">
    <MDCRenderer
      :body="body"
      :data="data"
    />
  </div>
</template>

<script setup lang="ts">
// A raw AST skips the parser's checks, so the renderer must reject unsafe `v-model` paths on its own
const path = String(useRoute().query.path || '')
const data = { title: 'orig', user: { name: 'orig-name' } }
const body = {
  type: 'root',
  children: [
    { type: 'element', tag: 'model-probe', props: { 'v-model': path, ':fn': 'updateRuntimeData', 'path': path }, children: [] },
    { type: 'element', tag: 'model-result', props: { ':runtime': 'runtimeData' }, children: [] },
  ],
}
</script>
