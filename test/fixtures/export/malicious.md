# XSS / active content must not appear in export
<script>alert(1)</script>

[Click me](javascript:alert(1))

<img src="x" onerror="alert(1)" />

```js
const x = 1;
```
