<script lang="ts">
	import { getLocaleFromNavigator, locale, locales, _ } from 'svelte-i18n';
	import { get } from 'svelte/store';
	import {
		data_stack_store,
		usunits_store,
		show_gtfs_ids_store,
		ui_theme_store,
		show_seconds_store,
		show_stop_codes_store,
		show_countdown_to_stop_store,
		clock_skew_store,
		show_osm_ids_store
	} from '../globalstores';

	import { livedotscaling_store } from '../fontscalingstores';
	import HomeButton from './SidebarParts/home_button.svelte';

	import { locales_options, locales_options_lookup } from '../i18n';
	import { onMount } from 'svelte';

	let this_locale: string | undefined | null;
	import { getLocaleStorageOrNav } from '../i18n';
	import { getOptimalPixelRatio } from './maplibre_starter';
	import { init_stores } from './init_stores';
	import { tileBoundariesEnabled, setTileBoundariesEnabled } from '$lib/features/map/controller/tileBoundaryDebug';
import { footpathDebugEnabled, loadFootpathDebugPreference, setFootpathDebugEnabled } from '$lib/features/directions/footpathDebug';
	init_stores();

	import { consentGiven } from '../globalstores';

	let consentGivenThisComponent = get(consentGiven);

	consentGiven.subscribe((value) => {
		consentGivenThisComponent = value;

		localStorage.setItem('cookie_consent', String(value));
	});

	let pixelRatioChosen = 1;

	onMount(() => {
		pixelRatioChosen = getOptimalPixelRatio();
		loadFootpathDebugPreference();
		const consent = localStorage.getItem('cookie_consent');
		if (consent === 'true') {
			consentGiven.set(true);
		} else if (consent === 'false') {
			consentGiven.set(false);
		}

		try {
			const canvas = document.createElement('canvas');
			let gl: any = canvas.getContext('webgl2');
			let versionText = 'WebGL 2';
			if (!gl) {
				gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
				versionText = 'WebGL 1';
			}
			if (gl) {
				const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
				const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
				const maxViewportDimsArray = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
				const maxViewportDims = maxViewportDimsArray
					? `${maxViewportDimsArray[0]}x${maxViewportDimsArray[1]}`
					: 'Unknown';
				const attribs = gl.getContextAttributes();
				const antialias = attribs ? attribs.antialias : false;

				webglInfo = {
					supported: true,
					versionText,
					version: gl.getParameter(gl.VERSION) || '',
					vendor: gl.getParameter(gl.VENDOR) || '',
					renderer: gl.getParameter(gl.RENDERER) || '',
					shadingLanguageVersion: gl.getParameter(gl.SHADING_LANGUAGE_VERSION) || '',
					unmaskedRenderer: debugInfo
						? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) || ''
						: '',
					unmaskedVendor: debugInfo ? gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) || '' : '',
					maxTextureSize,
					maxViewportDims,
					antialias
				};
			}
		} catch (e) {
			console.error('Failed to get WebGL debug info:', e);
		}
	});

	let show_seconds = get(show_seconds_store);

	let theme_selector = get(ui_theme_store);

	let live_dots_scale = get(livedotscaling_store);

	let clock_skew = get(clock_skew_store);
	clock_skew_store.subscribe((val) => {
		clock_skew = val;
	});

	show_seconds_store.subscribe((value) => {
		show_seconds = value;
	});

	livedotscaling_store.subscribe((value) => {
		live_dots_scale = value;
	});

	ui_theme_store.subscribe((value) => {
		theme_selector = value;
	});

	function locale_code_to_name(locale: string | null | undefined) {
		if (locale == null || locale == undefined) {
			return '--';
		} else {
			let temp = locales_options_lookup[locale];
			if (temp == null || temp == undefined) {
				return locale;
			} else {
				return temp;
			}
		}
	}

	locale.subscribe((newval) => {
		this_locale = newval;
	});

	let show_gtfs_ids = get(show_gtfs_ids_store);

	show_gtfs_ids_store.subscribe((value) => {
		show_gtfs_ids = value;
	});

	const commitID = _COMMIT_ID;
	const commitDate = _COMMIT_DATE;

	let webglInfo = {
		supported: false,
		versionText: '',
		unmaskedRenderer: '',
		unmaskedVendor: '',
		renderer: '',
		vendor: '',
		version: '',
		shadingLanguageVersion: '',
		maxTextureSize: 0,
		maxViewportDims: '',
		antialias: false
	};
</script>

<HomeButton />
<div class="px-3 pt-1 flex flex-col h-full select-text">
	<h1 class="text-3xl font-medium mb-2">{$_('settings')}</h1>
	<details class="mb-3 rounded-md border border-gray-300 p-2 dark:border-gray-700">
		<summary class="cursor-pointer text-xs text-gray-500">Developer / diagnostics</summary>
		<label class="mt-2 flex items-center gap-2 text-sm">
			<input type="checkbox" checked={$tileBoundariesEnabled} on:change={(e) => setTileBoundariesEnabled(e.currentTarget.checked)} />
			Show tile boundaries
		</label>
		<label class="mt-2 flex items-center gap-2 text-sm">
			<input type="checkbox" checked={$footpathDebugEnabled} on:change={(e) => setFootpathDebugEnabled(e.currentTarget.checked)} />
			Enable footpath debugger
		</label>
		<p class="mt-1 text-xs text-gray-500">Requires an Edelweiss server started with --enable-footpath-debug.</p>
	</details>
	<span class="text-xl block">{$_('language')}</span>
	<p>{$locale}</p>
	<select
		bind:value={$locale}
		class="text-black bg-white dark:bg-gray-900 dark:text-white p-1 border-2 my-1 border-seashore dark:border-seashoredark rounded-md"
	>
		{#each $locales as locale}
			<option value={locale} class="text-black bg-white dark:bg-gray-900 dark:text-white"
				>{locale_code_to_name(locale)}</option
			>
		{/each}
	</select>
	<span class="block my-2"></span>
	<span class="text-xl block mb-1">{$_('mapstyle')}</span>

	<!-- Radio selector -->
	<div class="mb-2">
		<div class="">
			<input
				type="radio"
				id="system"
				name="system"
				value="system"
				checked={theme_selector === 'system'}
				on:click={() => {
					ui_theme_store.set('system');
				}}
			/>
			<label for="system">{$_('system_theme')}</label>
		</div>
		<div>
			<input
				type="radio"
				id="light"
				name="light"
				value="light"
				checked={theme_selector === 'light'}
				on:click={() => {
					ui_theme_store.set('light');
				}}
			/>
			<label for="system">{$_('light_theme')}</label>
		</div>
		<div>
			<input
				type="radio"
				id="dark"
				name="dark"
				value="dark"
				checked={theme_selector === 'dark'}
				on:click={() => {
					ui_theme_store.set('dark');
				}}
			/>
			<label for="dark">{$_('dark_theme')}</label>
		</div>
	</div>

	<div class="flex flex-row gap-x-2">
		<input
			type="checkbox"
			checked={get(usunits_store)}
			class="accent-seashore"
			on:click={() => {
				usunits_store.update((x) => !x);
				window.localStorage.usunits = get(usunits_store);
			}}
			on:keydown={(e) => {
				if (e.key === 'Enter') {
					usunits_store.update((x) => !x);
					window.localStorage.usunits = get(usunits_store);
				}
			}}
		/>
		<p>{$_('useUSunits')}</p>
	</div>
	<div class="flex flex-row gap-x-2">
		<input
			type="checkbox"
			checked={get(show_gtfs_ids_store)}
			class="accent-seashore"
			on:click={() => {
				show_gtfs_ids_store.update((x) => !x);
				window.localStorage.show_gtfs_ids = get(show_gtfs_ids_store);
			}}
			on:keydown={(e) => {
				if (e.key === 'Enter') {
					show_gtfs_ids_store.update((x) => !x);
					window.localStorage.show_gtfs_ids = get(show_gtfs_ids_store);
				}
			}}
		/>
		<p>{$_('show_gtfs_ids')}</p>
	</div>

	<div class="flex flex-row gap-x-2">
		<input
			type="checkbox"
			checked={get(show_stop_codes_store)}
			class="accent-seashore"
			on:click={() => {
				show_stop_codes_store.update((x) => !x);
				window.localStorage.show_stop_codes = get(show_stop_codes_store);
			}}
			on:keydown={(e) => {
				if (e.key === 'Enter') {
					show_stop_codes_store.update((x) => !x);
					window.localStorage.show_stop_codes = get(show_stop_codes_store);
				}
			}}
		/>
		<p>{$_('show_stop_codes')}</p>
	</div>

	<div class="flex flex-row gap-x-2">
		<input
			type="checkbox"
			checked={get(show_osm_ids_store)}
			class="accent-seashore"
			on:click={() => {
				show_osm_ids_store.update((x) => !x);
				window.localStorage.show_osm_ids = get(show_osm_ids_store);
			}}
			on:keydown={(e) => {
				if (e.key === 'Enter') {
					show_osm_ids_store.update((x) => !x);
					window.localStorage.show_osm_ids = get(show_osm_ids_store);
				}
			}}
		/>
		<p>{$_('show_osm_ids')}</p>
	</div>

	<div class="flex flex-row gap-x-2">
		<input
			type="checkbox"
			class="accent-seashore"
			checked={show_seconds}
			on:click={(e) => {
				show_seconds_store.set(e.target.checked);
			}}
			on:keydown={(e) => {
				show_seconds_store.set(e.target.checked);
			}}
		/>
		<p>{$_('show_seconds_in_trips')}</p>
	</div>

	<div class="flex flex-row gap-x-2">
		<input
			type="checkbox"
			class="accent-seashore"
			checked={get(show_countdown_to_stop_store)}
			on:click={() => {
				show_countdown_to_stop_store.update((x) => !x);
				window.localStorage.show_countdown_to_stop = get(show_countdown_to_stop_store);
			}}
			on:keydown={(e) => {
				if (e.key === 'Enter') {
					show_countdown_to_stop_store.update((x) => !x);
					window.localStorage.show_countdown_to_stop = get(show_countdown_to_stop_store);
				}
			}}
		/>
		<p>{$_('show_countdown')}</p>
	</div>

	<div class="text-xl">
		{$_('dotfontscaling')}
	</div>

	<div class="my-2">
		<div class="flex flex-row text-md gap-x-3 align-middle">
			<p class="text-lg my-auto font-mono">{live_dots_scale.toFixed(1)}</p>

			<div class=" select-none flex flex-row rounded-2xl bg-gray-50 dark:bg-gray-800">
				<div class="border-2 border-gray-300 dark:border-gray-600 rounded-2xl flex flex-row">
					<div
						class="select-none flex-1 flex items-center justify-center py-2 px-4 cursor-pointer"
						on:click={() => {
							livedotscaling_store.update((s) => Math.max(0.1, s - 0.1));
						}}
					>
						<p>{'-'}</p>
					</div>
					<div class="border-l-2 border-gray-300 dark:border-gray-600">
						<div
							class="select-none flex-1 flex items-center justify-center py-2 px-4 cursor-pointer"
							on:click={() => {
								livedotscaling_store.update((s) => s + 0.1);
							}}
						>
							<p>{'+'}</p>
						</div>
					</div>
				</div>
			</div>
		</div>
	</div>

	<div class="flex flex-row gap-x-2">
		<input
			type="checkbox"
			class="accent-seashore"
			checked={consentGivenThisComponent}
			on:click={(e) => {
				consentGivenThisComponent = e.target.checked;
				consentGiven.set(e.target.checked);
			}}
			on:keydown={(e) => {
				consentGivenThisComponent = e.target.checked;
				consentGiven.set(e.target.checked);
			}}
		/>
		<p>{$_('consentsettinganalytics')}</p>
	</div>

	{#if commitID}
		<a
			target={'_blank'}
			href="https://github.com/catenarytransit/catenary-frontend/commit/{commitID}"
		>
			<br />{$_('commitid')}: <u>{commitID.substring(0, 7)}</u>
		</a>
	{/if}
	{#if commitDate}
		<p>{$_('commitdate')}: {commitDate}</p>
	{/if}

	{#if clock_skew !== null}
		<p>Clock Skew: {(clock_skew / 1000).toFixed(2)} s</p>
	{/if}

	<div
		class="mt-4 pt-2 border-t border-gray-200 dark:border-gray-800 text-xs text-gray-500 dark:text-gray-400 select-text"
	>
		<p class="font-semibold text-sm mb-1 text-gray-700 dark:text-gray-300">WebGL Diagnostics</p>
		{#if webglInfo.supported}
			<p>
				<span class="font-medium text-gray-600 dark:text-gray-400">Context:</span>
				{webglInfo.versionText}
			</p>
			{#if webglInfo.unmaskedRenderer}
				<p>
					<span class="font-medium text-gray-600 dark:text-gray-400">Renderer (Unmasked):</span>
					{webglInfo.unmaskedRenderer}
				</p>
			{/if}
			{#if webglInfo.unmaskedVendor}
				<p>
					<span class="font-medium text-gray-600 dark:text-gray-400">Vendor (Unmasked):</span>
					{webglInfo.unmaskedVendor}
				</p>
			{/if}
			<p>
				<span class="font-medium text-gray-600 dark:text-gray-400">Renderer:</span>
				{webglInfo.renderer}
			</p>
			<p>
				<span class="font-medium text-gray-600 dark:text-gray-400">Vendor:</span>
				{webglInfo.vendor}
			</p>
			<p>
				<span class="font-medium text-gray-600 dark:text-gray-400">GL Version:</span>
				{webglInfo.version}
			</p>
			<p>
				<span class="font-medium text-gray-600 dark:text-gray-400">GLSL Version:</span>
				{webglInfo.shadingLanguageVersion}
			</p>
			<p>
				<span class="font-medium text-gray-600 dark:text-gray-400">Max Texture Size:</span>
				{webglInfo.maxTextureSize}px
			</p>
			<p>
				<span class="font-medium text-gray-600 dark:text-gray-400">Max Viewport Dims:</span>
				{webglInfo.maxViewportDims}
			</p>
			<p>
				<span class="font-medium text-gray-600 dark:text-gray-400">Antialiasing:</span>
				{webglInfo.antialias ? 'Supported' : 'Not Supported'}
			</p>
		{:else}
			<p class="text-red-500">WebGL not supported or disabled</p>
		{/if}
	</div>

	<p>Chosen maplibre pixel ratio: {pixelRatioChosen}</p>
</div>
