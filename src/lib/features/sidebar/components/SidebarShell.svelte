<script lang="ts">
	import { onMount } from 'svelte';
	import { data_stack_store, loadingRouteSignal, usunits_store } from '$root/globalstores';
	import SidebarContent from './SidebarContent.svelte';
	import type { SidebarController } from '../controller/createSidebarController';

	export let controller: SidebarController;
	export let darkMode: boolean;

	const state = controller.state;
	$: latestItem = $data_stack_store[$data_stack_store.length - 1] ?? null;

	onMount(() => controller.start());
</script>

<button
	type="button"
	class="fixed z-30 hidden items-center rounded-r-md bg-white p-1 text-black md:flex dark:bg-gray-900 dark:text-white"
	aria-label={$state.position === 'full' ? 'Close sidebar' : 'Open sidebar'}
	on:click={controller.toggle}
	style={`left: ${$state.collapserLeft}; top: ${$state.collapserTop};`}
>
	<span class="material-symbols-outlined my-auto block">
		{$state.position === 'none' ? 'chevron_right' : 'chevron_left'}
	</span>
</button>

<aside
	id="catenary-sidebar"
	style={`height: ${$state.height}; transform: translateX(${$state.translateX});`}
	class="fixed bottom-0 left-0 z-20 flex w-full flex-col rounded-t-2xl bg-white text-black sm:w-2/5 md:top-0 md:bottom-0 md:h-full md:w-[380px] md:rounded-none xl:w-[480px] dark:bg-gray-900 dark:text-white"
	aria-label="Trip and map information"
>
	<div
		class="flex flex-row py-2 md:hidden"
		on:mousedown={controller.startDrag}
		on:touchstart={controller.startDrag}
		aria-label="Resize sidebar"
		role="presentation"
	>
		<div class="mx-auto rounded-lg bg-sky-500 px-8 py-1 dark:bg-sky-400"></div>
	</div>

	{#if $loadingRouteSignal}
		<div role="status" class="flex shrink-0 items-center gap-1 px-4 py-3 md:mt-12">
			<span class="mr-1">Loading routes</span>
			{#each [0, 120, 240] as delay}
				<span aria-hidden="true" class="route-dot" style:animation-delay={delay + 'ms'}></span>
			{/each}
		</div>
	{/if}

	<SidebarContent
		usunits={$usunits_store}
		latest_item_on_stack={latestItem}
		{darkMode}
	/>
</aside>

<style>
	.route-dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: currentColor;
	}

	@media (prefers-reduced-motion: no-preference) {
		.route-dot {
			animation: route-bounce 800ms ease-in-out infinite;
		}
	}

	@keyframes route-bounce {
		0%, 50%, 100% { transform: translateY(0); }
		25% { transform: translateY(-4px); }
	}
</style>
