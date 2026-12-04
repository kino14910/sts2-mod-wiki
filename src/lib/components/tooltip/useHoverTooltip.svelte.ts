/**
 * 悬浮提示的共享状态机。
 *
 * 行为对齐 slaythespire.wiki.gg 的 `attachTooltip`：100ms 延迟显示、光标跟随、
 * 贴边时翻到光标左侧/上方、指针离开即收起。在此之上补了三件原站点没有的事：
 * 键盘 focus 可达、触摸长按、滚动时指针不在触发器上就收起。
 *
 * 浮层本身由 `HoverTooltip` 渲染并挂到 body，所以这里只管坐标与可见性。
 */

const SHOW_DELAY = 100
const OFFSET = 15
const EDGE = 8
const TOUCH_HIDE_DELAY = 2500

export interface HoverTooltipState {
	readonly visible: boolean
	readonly x: number
	readonly y: number
	enter: (event: MouseEvent) => void
	move: (event: MouseEvent) => void
	leave: () => void
	focus: () => void
	touch: (event: TouchEvent) => void
	registerTip: (element: HTMLElement) => () => void
	registerTrigger: (element: HTMLElement) => () => void
}

export function useHoverTooltip(enabled: () => boolean): HoverTooltipState {
	let visible = $state(false)
	let x = $state(0)
	let y = $state(0)

	let tipEl: HTMLElement | undefined
	let triggerEl: HTMLElement | undefined
	let timer: ReturnType<typeof setTimeout> | undefined
	let frame = 0
	let pointerX = 0
	let pointerY = 0

	function place(px: number, py: number) {
		const rect = tipEl?.getBoundingClientRect()
		const width = rect?.width || 420
		const height = rect?.height || 160
		// 先翻到光标左侧 / 上方，再夹紧到视口内，避免贴边时整块被裁掉
		let left = px + OFFSET
		if (left + width > window.innerWidth - EDGE) left = px - width - OFFSET
		let top = py + OFFSET
		if (top + height > window.innerHeight - EDGE) top = py - height - OFFSET
		x = Math.max(EDGE, Math.min(left, window.innerWidth - width - EDGE))
		y = Math.max(EDGE, Math.min(top, window.innerHeight - height - EDGE))
	}

	function show() {
		if (!enabled()) return
		visible = true
		place(pointerX, pointerY)
	}

	function leave() {
		clearTimeout(timer)
		timer = undefined
		visible = false
	}

	function enter(event: MouseEvent) {
		if (!enabled()) return
		clearTimeout(timer)
		pointerX = event.clientX
		pointerY = event.clientY
		timer = setTimeout(show, SHOW_DELAY)
	}

	function move(event: MouseEvent) {
		pointerX = event.clientX
		pointerY = event.clientY
		if (!visible || frame) return
		frame = requestAnimationFrame(() => {
			frame = 0
			place(pointerX, pointerY)
		})
	}

	function focus() {
		if (!enabled()) return
		const rect = triggerEl?.getBoundingClientRect()
		if (!rect) return
		clearTimeout(timer)
		pointerX = rect.left
		pointerY = rect.bottom
		visible = true
		place(pointerX, pointerY)
	}

	function touch(event: TouchEvent) {
		if (!enabled()) return
		const point = event.touches[0]
		if (!point) return
		pointerX = point.clientX
		pointerY = point.clientY
		visible = true
		place(pointerX, pointerY)
		clearTimeout(timer)
		timer = setTimeout(leave, TOUCH_HIDE_DELAY)
	}

	// 浮层挂载后才能量到真实尺寸；首帧只能用 fallback 尺寸，贴边时会算错位置。
	$effect(() => {
		if (!visible) return
		place(pointerX, pointerY)
	})

	// 浮层是 fixed，页面滚动后指针可能已经离开触发器，此时应当收起而不是停在原地。
	$effect(() => {
		const onScroll = () => {
			if (!visible) return
			const under = document.elementFromPoint(pointerX, pointerY)
			if (!under || !triggerEl?.contains(under)) leave()
		}
		window.addEventListener('scroll', onScroll, { passive: true, capture: true })
		return () => window.removeEventListener('scroll', onScroll, { capture: true })
	})

	return {
		get visible() {
			return visible
		},
		get x() {
			return x
		},
		get y() {
			return y
		},
		enter,
		move,
		leave,
		focus,
		touch,
		registerTip(element: HTMLElement) {
			tipEl = element
			return () => {
				if (tipEl === element) tipEl = undefined
			}
		},
		registerTrigger(element: HTMLElement) {
			triggerEl = element
			return () => {
				if (triggerEl === element) triggerEl = undefined
			}
		}
	}
}
