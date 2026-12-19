import { pathToFileURL } from 'node:url';
import { FakeLoomiFlowServer } from './fakeLoomiFlowServer.mjs';
import { FakeMsg91Server } from './fakeMsg91Server.mjs';
import { FakeRazorpayServer } from './fakeRazorpayServer.mjs';

export { FakeRazorpayServer, FakeLoomiFlowServer, FakeMsg91Server };

export async function startAllFakeServers(opts = {}) {
  const razorpay = new FakeRazorpayServer(opts.razorpay);
  const loomiflow = new FakeLoomiFlowServer(opts.loomiflow);
  const msg91 = new FakeMsg91Server(opts.msg91);

  const [rzp, lf, m91] = await Promise.all([
    razorpay.start(opts.ports?.razorpay ?? 0),
    loomiflow.start(opts.ports?.loomiflow ?? 0),
    msg91.start(opts.ports?.msg91 ?? 0),
  ]);

  return {
    razorpay,
    loomiflow,
    msg91,
    urls: {
      razorpayBaseUrl: rzp.baseUrl,
      loomiflowApiUrl: lf.baseUrl,
      msg91ApiUrl: m91.baseUrl,
    },
    stopAll: async () => {
      await Promise.all([razorpay.stop(), loomiflow.stop(), msg91.stop()]);
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startAllFakeServers({
    ports: {
      razorpay: Number(process.env.FAKE_RAZORPAY_PORT || 19001),
      loomiflow: Number(process.env.FAKE_LOOMIFLOW_PORT || 19002),
      msg91: Number(process.env.FAKE_MSG91_PORT || 19003),
    },
  })
    .then((started) => {
      console.log('Fake provider servers listening (localhost only):', JSON.stringify(started.urls));
      const shutdown = async () => {
        await started.stopAll();
        process.exit(0);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('Failed to start fake provider servers:', err);
      process.exit(1);
    });
}
