<template>
  <div id="resolved-props">
    <MDC :value="md" />
  </div>
</template>

<script setup lang="ts">
// Bound values that are not JSON are treated as paths into document data and resolved at render time.
// `bio` carries an unsafe `innerHTML`, `embed` / `link` unsafe `javascript:` URLs, `attrs` only safe props.
const md = `---
bio:
  innerHTML: "<img src=x onerror=alert(1)>"
embed: "javascript:alert(1)"
link: "javascript:alert(1)"
safeLink: "/safe/path"
attrs:
  title: ok
  class: safe
---

::div{v-bind="bio"}
::

<iframe :src="embed"></iframe>

<svg viewBox="0 0 10 10">
  <a :xlink:href="link">click</a>
  <a :xlink:href="safeLink">click</a>
</svg>

::div{v-bind="attrs"}
::
`
</script>
