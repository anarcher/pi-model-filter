// The model filter's icon: a plus and a minus, drawn at the size and in the colour of the place's icons.

export function FilterIcon() {
	return (
		<svg
			aria-hidden="true"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.2"
			style={{
				display: "block",
				flex: "none",
				inlineSize: "var(--semantic-dimension-size-icon)",
				blockSize: "var(--semantic-dimension-size-icon)",
			}}
			viewBox="0 0 24 24"
		>
			<path d="M3 8.5h11M8.5 3v11M12 18.5h9" />
		</svg>
	);
}
