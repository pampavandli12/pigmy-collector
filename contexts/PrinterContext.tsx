/**
 * React context for the Bluetooth thermal printer's connection lifecycle
 * (scan, pair, connect/disconnect) on top of
 * `services/BluetoothPrinterService.ts`. Consumed via `usePrinter()`;
 * `components/PrinterManager.tsx` is its primary UI.
 */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import ExpoThermalPrinter from "../modules/expo-thermal-printer/src/ExpoThermalPrinterModule";
import BluetoothPrinterService, {
  PrinterDevice,
} from "../services/BluetoothPrinterService";
import { mmkv } from "../store/persistence";
import { captureException } from "../utils/crashReporting";
import { DEFAULT_PRINTER_STORAGE_KEY } from "../utils/constants";
import { showSnackbar } from "../utils/snackbar";

// Native event listener callbacks run outside React's render tree, so a throw
// inside one would be an unhandled native-bridge exception that no
// ErrorBoundary can catch. Wrap every one so it degrades to a reported error
// instead of taking the whole app down.
function safeListener<T extends (...args: never[]) => void>(
  label: string,
  handler: T,
): T {
  return ((...args: Parameters<T>) => {
    try {
      handler(...args);
    } catch (error) {
      captureException(error, { listener: label });
    }
  }) as T;
}

interface ConnectOptions {
  /** Skip the error snackbar — used for best-effort background auto-connect. */
  silent?: boolean;
  /** Device to remember as `connectedDevice` if it isn't in `availableDevices` yet. */
  fallbackDevice?: PrinterDevice;
}

interface PrinterContextType {
  isConnected: boolean;
  connectedDevice: PrinterDevice | null;
  availableDevices: PrinterDevice[];
  isScanning: boolean;
  scanForDevices: () => Promise<void>;
  pairPrinter: (address: string) => Promise<boolean>;
  connectToPrinter: (address: string, options?: ConnectOptions) => Promise<boolean>;
  disconnectPrinter: () => Promise<void>;
  requestPermissions: () => Promise<boolean>;
  getDefaultPrinter: () => PrinterDevice | null;
  setDefaultPrinter: (device: PrinterDevice | null) => void;
  connectToDefaultPrinter: () => Promise<boolean>;
}

const PrinterContext = createContext<PrinterContextType | undefined>(undefined);

export const usePrinter = () => {
  const context = useContext(PrinterContext);
  if (!context) {
    throw new Error("usePrinter must be used within PrinterProvider");
  }
  return context;
};

export const PrinterProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [isConnected, setIsConnected] = useState(false);
  const [connectedDevice, setConnectedDevice] = useState<PrinterDevice | null>(
    null
  );
  const [availableDevices, setAvailableDevices] = useState<PrinterDevice[]>([]);
  const [isScanning, setIsScanning] = useState(false);

  // Safety net: startScan() resolves immediately and relies on a native
  // "scanFinished" event to clear the spinner. If that event never fires (BT
  // turned off mid-scan, adapter error), this timeout ends the scan so the UI
  // isn't stuck disabled forever.
  const SCAN_TIMEOUT_MS = 20000;
  const scanTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearScanTimeout = useCallback(() => {
    if (scanTimeoutRef.current) {
      clearTimeout(scanTimeoutRef.current);
      scanTimeoutRef.current = null;
    }
  }, []);

  const upsertDevice = useCallback((device: PrinterDevice) => {
    setAvailableDevices((current) => {
      const index = current.findIndex((item) => item.address === device.address);
      if (index === -1) return [...current, device];

      const next = [...current];
      next[index] = { ...next[index], ...device };
      return next;
    });
  }, []);

  useEffect(() => {
    const deviceFound = ExpoThermalPrinter.addListener(
      "deviceFound",
      safeListener("printer.deviceFound", upsertDevice),
    );
    const scanStarted = ExpoThermalPrinter.addListener(
      "scanStarted",
      safeListener("printer.scanStarted", () => {
        setIsScanning(true);
      }),
    );
    const scanFinished = ExpoThermalPrinter.addListener(
      "scanFinished",
      safeListener("printer.scanFinished", (payload) => {
        clearScanTimeout();
        if (payload.devices?.length) {
          setAvailableDevices(payload.devices);
        }
        setIsScanning(false);
      }),
    );
    const paired = ExpoThermalPrinter.addListener(
      "paired",
      safeListener("printer.paired", upsertDevice),
    );
    const connected = ExpoThermalPrinter.addListener(
      "connected",
      safeListener("printer.connected", (device) => {
        setIsConnected(true);
        setConnectedDevice(device);
        upsertDevice({ ...device, connected: true });
      }),
    );
    const disconnected = ExpoThermalPrinter.addListener(
      "disconnected",
      safeListener("printer.disconnected", () => {
        setIsConnected(false);
        setConnectedDevice(null);
        setAvailableDevices((current) =>
          current.map((device) => ({ ...device, connected: false }))
        );
      }),
    );
    const connectionLost = ExpoThermalPrinter.addListener(
      "connectionLost",
      safeListener("printer.connectionLost", () => {
        setIsConnected(false);
        setConnectedDevice(null);
        setAvailableDevices((current) =>
          current.map((device) => ({ ...device, connected: false }))
        );
      }),
    );

    return () => {
      clearScanTimeout();
      deviceFound.remove();
      scanStarted.remove();
      scanFinished.remove();
      paired.remove();
      connected.remove();
      disconnected.remove();
      connectionLost.remove();
    };
  }, [upsertDevice, clearScanTimeout]);

  useEffect(() => {
    BluetoothPrinterService.isConnected()
      .then(setIsConnected)
      .catch(() => setIsConnected(false));
  }, []);

  const requestPermissions = useCallback(async (): Promise<boolean> => {
    try {
      const granted =
        await BluetoothPrinterService.requestBluetoothPermissions();
      if (granted) {
        const enabled = await BluetoothPrinterService.isBluetoothEnabled();
        if (!enabled) {
          await BluetoothPrinterService.enableBluetooth();
        }
      }
      return granted;
    } catch {
      showSnackbar("Unable to request Bluetooth permission.", { type: "error" });
      return false;
    }
  }, []);

  const scanForDevices = useCallback(async () => {
    setIsScanning(true);
    try {
      const hasPermission = await requestPermissions();
      if (!hasPermission) {
        showSnackbar("Bluetooth permission is required to find printers.", {
          type: "error",
        });
        clearScanTimeout();
        setIsScanning(false);
        return;
      }

      const pairedDevices = await BluetoothPrinterService.scanPairedDevices();
      setAvailableDevices(pairedDevices);
      await BluetoothPrinterService.startScan();

      clearScanTimeout();
      scanTimeoutRef.current = setTimeout(() => {
        scanTimeoutRef.current = null;
        setIsScanning(false);
      }, SCAN_TIMEOUT_MS);
    } catch {
      showSnackbar("Unable to scan for printers.", { type: "error" });
      clearScanTimeout();
      setIsScanning(false);
    }
  }, [requestPermissions, clearScanTimeout]);

  const pairPrinter = useCallback(async (address: string): Promise<boolean> => {
    try {
      return await BluetoothPrinterService.pairPrinter(address);
    } catch {
      showSnackbar("Unable to pair with the printer.", { type: "error" });
      return false;
    }
  }, []);

  const connectToPrinter = useCallback(
    async (address: string, options?: ConnectOptions): Promise<boolean> => {
      try {
        const success = await BluetoothPrinterService.connect(address);
        if (success) {
          const device =
            availableDevices.find((d) => d.address === address) ?? options?.fallbackDevice;
          setIsConnected(true);
          setConnectedDevice(
            device || { name: "Unknown", address, paired: true, connected: true }
          );
        }
        return success;
      } catch {
        if (!options?.silent) {
          showSnackbar("Unable to connect to the printer.", { type: "error" });
        }
        return false;
      }
    },
    [availableDevices]
  );

  const disconnectPrinter = useCallback(async () => {
    try {
      await BluetoothPrinterService.disconnect();
      setIsConnected(false);
      setConnectedDevice(null);
    } catch {
      showSnackbar("Unable to disconnect the printer.", { type: "error" });
    }
  }, []);

  // Storage may not be initialized yet (PrinterProvider mounts before
  // AuthProvider's initPersistence completes), so every read/write here is
  // best-effort: a preference that fails to load/save just behaves as unset.
  const getDefaultPrinter = useCallback((): PrinterDevice | null => {
    try {
      const raw = mmkv.getString(DEFAULT_PRINTER_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as PrinterDevice) : null;
    } catch {
      return null;
    }
  }, []);

  const setDefaultPrinter = useCallback((device: PrinterDevice | null) => {
    try {
      if (device) {
        mmkv.set(DEFAULT_PRINTER_STORAGE_KEY, JSON.stringify(device));
      } else {
        mmkv.remove(DEFAULT_PRINTER_STORAGE_KEY);
      }
    } catch {
      // Storage not ready; the preference silently stays unset.
    }
  }, []);

  const connectToDefaultPrinter = useCallback(async (): Promise<boolean> => {
    if (isConnected) return true;
    const defaultDevice = getDefaultPrinter();
    if (!defaultDevice) return false;
    return connectToPrinter(defaultDevice.address, {
      silent: true,
      fallbackDevice: defaultDevice,
    });
  }, [isConnected, getDefaultPrinter, connectToPrinter]);

  const value: PrinterContextType = {
    isConnected,
    connectedDevice,
    availableDevices,
    isScanning,
    scanForDevices,
    pairPrinter,
    connectToPrinter,
    disconnectPrinter,
    requestPermissions,
    getDefaultPrinter,
    setDefaultPrinter,
    connectToDefaultPrinter,
  };

  return (
    <PrinterContext.Provider value={value}>{children}</PrinterContext.Provider>
  );
};
