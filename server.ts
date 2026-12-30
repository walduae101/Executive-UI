import { defineRpcContract, type RoomPluginApi } from "@cloudroom-dev/plugin-sdk";
import { z } from "zod";
import { createSetup, statusSchema } from "./src/setup";

export const rpcContract = defineRpcContract({
  status: { input: z.null(), output: statusSchema },
  apply: { input: z.null(), output: statusSchema },
  stop: { input: z.null(), output: statusSchema },
  goBack: { input: z.null(), output: statusSchema },
});

export default function plugin(room: RoomPluginApi) {
  const setup = createSetup(room);
  room.rpc.register(rpcContract, {
    status: () => setup.status(),
    apply: () => setup.apply(),
    stop: () => setup.stop(),
    goBack: () => setup.goBack(),
  });
}
