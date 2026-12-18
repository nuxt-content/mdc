<script setup lang="ts">
import { getCurrentInstance } from 'vue'

// Fires its `v-model` handler (and `updateRuntimeData` directly) with an XSS payload while it is set up,
// so a later `ModelResult` shows whether the document data or `Object.prototype` was written to.
const props = defineProps<{ modelValue?: any, fn?: (path: string, value: any) => unknown, path?: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

const payload = '<img src=x onerror=alert(document.domain)>'
const hasHandler = Boolean(getCurrentInstance()?.vnode.props?.['onUpdate:modelValue'])

emit('update:modelValue', payload)
if (props.fn && props.path !== undefined) {
  props.fn(props.path, payload)
}
</script>

<template>
  <span
    class="model-probe"
    :data-has-handler="hasHandler"
  />
</template>
