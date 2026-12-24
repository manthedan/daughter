/** A thread that helps the worker with the model's arithmetic. */
import { assist, type Post } from "./simd.ts";

self.onmessage = ({ data }: MessageEvent<Post>) => assist(data);
