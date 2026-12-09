<template>
  <div id="resolved-props">
    <MDC :value="md" />
  </div>
</template>

<script setup lang="ts">
// Bound values that are not JSON are treated as paths into document data and resolved at render time.
// `bio` carries an unsafe `innerHTML`, `embed` an unsafe `javascript:` URL, `attrs` only safe props.
const md = `---
bio:
  innerHTML: "<img src=x onerror=alert(1)>"
embed: "javascript:alert(1)"
attrs:
  title: ok
  class: safe
---

::div{v-bind="bio"}
::

<iframe :src="embed"></iframe>

::div{v-bind="attrs"}
::
`
</script>
