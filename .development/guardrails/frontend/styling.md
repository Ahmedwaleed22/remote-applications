# Styling

Remote injects extension styles into a shared document. Use ordinary CSS and
[Remote's theme tokens](https://github.com/futrx-com/remote.futrx/blob/main/docs/dev/installable-applications/09-styling-and-icons.md).
Use the host's popup, drawer and button APIs for standard chrome. Follow the
host's typography, spacing and control sizes on each surface.

```css
.code-server-settings textarea {
  box-sizing: border-box;
  width: 100%;
  color: rgb(var(--fg));
  background: rgb(var(--bg-inset-rgb));
  border: 1px solid var(--line);
}

.code-server-settings :focus-visible {
  outline: 2px solid rgb(var(--accent-blue));
  outline-offset: 2px;
}
```

- Start each selector with a class equal to the app id or `remote-<id>`.
  A dash or underscore may introduce a component suffix. Scope each selector
  in a comma-separated list, even inside media queries. Avoid sibling selectors
  that leave the application root. Namespace keyframe names too.
- Place styles in `ui/style/`. The loader discovers direct CSS children in
  sorted order when `ui.styles` is omitted. When order matters, list **all**
  styles explicitly, including any third-party CSS under `vendor/`. Paths are
  relative to `ui/`. Review vendor CSS for collisions before shipping.
- Keep static styling in CSS. Use classes for state changes and reserve inline
  values for measured positions, sizes and other runtime data. The checker
  flags direct literal style assignments and style element creation.
- Verify light and dark themes, long values, disabled controls and narrow
  screens. Check that controls outside the app remain unchanged.
