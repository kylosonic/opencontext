# OpenContext TypeScript SDK

Thin fetch-based client for jobs, URL imports, uploads, exports, and job
waiting over SSE with polling fallback.

```ts
import { OpenContextClient } from "@kylosonic/opencontext-sdk";

const client = new OpenContextClient({
  baseUrl: "https://opencontext.example.com",
  apiKey: process.env.OPENCONTEXT_API_KEY!,
});

const { id } = await client.importUrl("https://example.com/demo.mp4");
const job = await client.waitForJob(id);
console.log(job.status);
```

Create keys from the personal usage page or a team management page.
