/**
 * 把节点挂到 `document.body`。
 *
 * 浮层用 `position: fixed` 定位，但祖先元素上的 `contain`（`container-type` 会隐式带上
 * `contain: layout style`）、`transform`、`filter`、`backdrop-filter` 都会让它以那个祖先
 * 而不是视口作为包含块，位置随之整体偏移；祖先的 `overflow: hidden` 还会把它裁掉。
 * 卡片路由里的 `.card-thumb` 就是 `container-type: inline-size`，所以那里必然错位。
 * 挂到 body 后同时解决定位基准与层叠顺序，和 wiki 把 `.custom-tooltip` 塞进 body 的做法一致。
 */
export function portal(node: HTMLElement) {
	document.body.appendChild(node)
	return () => node.remove()
}
