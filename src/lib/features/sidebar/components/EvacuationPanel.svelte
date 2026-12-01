<script lang="ts">
	import type { EvacuationDetails } from '$lib/features/map/layers/evacuationDetails';
	export let details: EvacuationDetails;
</script>

<section class="min-h-0 flex-1 overflow-y-auto px-4 py-3 select-text">
	<h1 class="mb-3 text-xl font-bold {details.tone === 'order' ? 'text-red-800 dark:text-red-300' : details.tone === 'warning' ? 'text-amber-800 dark:text-amber-300' : ''}">{details.status}</h1>
	{#if details.fields.length}
		<dl class="space-y-3 text-sm">
			{#each details.fields as field}
				<div>
					<dt class="font-semibold">{field.label}</dt>
					<dd class="whitespace-pre-wrap break-words">{field.value}</dd>
				</div>
			{/each}
		</dl>
	{:else}
		<p class="text-sm">No additional details were provided for this evacuation area.</p>
	{/if}
	<p class="mt-4 text-sm"><strong>Source:</strong> {details.source}</p>
	{#if details.url}
		<a class="mt-2 block break-words underline" href={details.url} target="_blank" rel="noopener noreferrer">View source evacuation information</a>
	{/if}
	<p class="mt-4 text-xs">This is a snapshot of the selected map feature. Check local emergency authorities for current evacuation instructions.</p>
</section>
