import NumberInput from "./NumberInput";
import { LOCAL_POLICY_OPTIONS, normalizeLocalPolicy, normalizeLocalInterval } from "../utils/localScheduling";
import React, { useState, useEffect } from "react";
import { useGlobalState } from "../context/GlobalStates";
import { MACHINE_ICON_MAP } from "../utils/machineIcons";
import { formatUtilizationTime, formatEnergy } from "../utils/formatTime";
import {
  DEFAULT_EET_MEAN,
  DEFAULT_EET_STD_DEV,
  getMachineEetMean,
  getMachineEetStdDev,
  sourceEetKey,
} from "../utils/executionTime";
import { connectedSources } from "../utils/connections";
import {
  nonNegativeNumberDraft,
  nonNegativeNumberValue,
} from "../utils/numericInput";
import {
  machineProcessingEnergyRateJPerKb,
} from "../utils/energy";

const MACHINE_PRESETS = [
  { name: "CPU", icon: "MdComputer" },
  { name: "GPU", icon: "MdMemory" },
  { name: "ARM", icon: "MdDeveloperBoard" },
  { name: "Cloud VM", icon: "MdCloud" },
];

const EditMachineProperties = ({
  selectedMachine,
  setSelectedMachine,
  onSave,
  setAnimatedMachines,
}) => {
  const { iot, edges, nodes } = useGlobalState();
  const connectedIot = connectedSources(iot, selectedMachine.id, edges, nodes);
  const [editMode, setEditMode] = useState(false);
  const [editedMachine, setEditedMachine] = useState({});

  useEffect(() => {
    setEditedMachine({
      id: selectedMachine.id,
      name: selectedMachine.name || "",
      icon: selectedMachine.icon,
      power: selectedMachine.power || 0,
      idle_power: selectedMachine.idle_power || 0,
      energySource: selectedMachine.energySource || "Grid-Powered",
      batteryCapacityJ: selectedMachine.batteryCapacityJ ?? 100,
      processingEnergyPerKbJ: machineProcessingEnergyRateJPerKb(selectedMachine),
      replicas: selectedMachine.replicas || 1,
      localSchedulingPolicy: normalizeLocalPolicy(selectedMachine.localSchedulingPolicy),
      localTimeSliceSeconds: normalizeLocalInterval(selectedMachine.localTimeSliceSeconds),
      price: selectedMachine.price || 0,
      cost: selectedMachine.cost || 0,
      utilization_time: selectedMachine.utilization_time || 0,
      total_cost: selectedMachine.total_cost || 0,
      total_tasks: selectedMachine.total_tasks || 0,
      eet: selectedMachine.eet || {},
      eetStdDev: selectedMachine.eetStdDev || {},
    });
  }, [selectedMachine]);

  const handlePresetSelect = async (preset) => {
    if (editMode) {
      setEditedMachine((prev) => ({
        ...prev,
        name: preset.name,
        icon: preset.icon,
      }));
    } else {
      const updated = {
        ...selectedMachine,
        name: preset.name,
        icon: preset.icon,
      };
      setSelectedMachine(updated);
      setAnimatedMachines((prev) =>
        prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m)),
      );
      await onSave(updated);
    }
  };

  const PresetPicker = () => (
    <div className="mb-4">
      <p className="text-xs font-bold text-gray-500 uppercase mb-2">
        Hardware Preset
      </p>
      <div className="grid grid-cols-4 gap-1">
        {MACHINE_PRESETS.map((preset) => {
          const active = editMode
            ? editedMachine.icon === preset.icon
            : selectedMachine.icon === preset.icon;
          const Icon = MACHINE_ICON_MAP[preset.icon];
          return (
            <button
              key={preset.name}
              title={preset.name}
              onClick={() => handlePresetSelect(preset)}
              className={`flex flex-col items-center p-1.5 rounded border text-xs transition hover:bg-blue-50 ${
                active ? "border-blue-500 bg-blue-50" : "border-gray-200"
              }`}
            >
              {Icon && <Icon size={22} />}
              <span
                className="mt-0.5 text-gray-600 truncate w-full text-center"
                style={{ fontSize: "9px" }}
              >
                {preset.name}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );

  const handleEETChange = (iotName, field, value) => {
    setEditedMachine((prev) => ({
      ...prev,
      [field]: { ...prev[field], [iotName]: value },
    }));
  };

  const handleSave = async () => {
    try {
      const updatedMachine = {
        ...selectedMachine,
        ...editedMachine,
        localSchedulingPolicy: normalizeLocalPolicy(editedMachine.localSchedulingPolicy),
        localTimeSliceSeconds: normalizeLocalInterval(editedMachine.localTimeSliceSeconds),
        batteryCapacityJ: nonNegativeNumberValue(
          editedMachine.batteryCapacityJ,
        ),
        processingEnergyPerKbJ: nonNegativeNumberValue(
          editedMachine.processingEnergyPerKbJ,
        ),
        eet: {
          ...editedMachine.eet,
          ...Object.fromEntries(connectedIot.map((node) => [
            sourceEetKey(node.id),
            getMachineEetMean(editedMachine, node.id, node.properties.task_type),
          ])),
        },
        eetStdDev: {
          ...editedMachine.eetStdDev,
          ...Object.fromEntries(connectedIot.map((node) => [
            sourceEetKey(node.id),
            getMachineEetStdDev(editedMachine, node.id, node.properties.task_type),
          ])),
        },
      };
      // Update local state
      setSelectedMachine(updatedMachine);

      // Update animated machines
      setAnimatedMachines((prev) =>
        prev.map((machine) =>
          machine.id === updatedMachine.id
            ? { ...machine, ...updatedMachine }
            : machine,
        ),
      );

      // Call the save handler from parent
      await onSave(updatedMachine);

      setEditMode(false);
    } catch (error) {
      console.error("Failed to save machine properties:", error);
      alert("Failed to save machine properties");
    }
  };

  const handleCancel = () => {
    setEditedMachine({
      id: selectedMachine.id || -1,
      name: selectedMachine.name || "",
      icon: selectedMachine.icon,
      power: selectedMachine.power || 0,
      idle_power: selectedMachine.idle_power || 0,
      energySource: selectedMachine.energySource || "Grid-Powered",
      batteryCapacityJ: selectedMachine.batteryCapacityJ ?? 100,
      processingEnergyPerKbJ: machineProcessingEnergyRateJPerKb(selectedMachine),
      replicas: selectedMachine.replicas || 1,
      localSchedulingPolicy: normalizeLocalPolicy(selectedMachine.localSchedulingPolicy),
      localTimeSliceSeconds: normalizeLocalInterval(selectedMachine.localTimeSliceSeconds),
      price: selectedMachine.price || 0,
      cost: selectedMachine.cost || 0,
      utilization_time: selectedMachine.utilization_time || 0,
      total_cost: selectedMachine.total_cost || 0,
      total_tasks: selectedMachine.total_tasks || 0,
      eet: selectedMachine.eet || {},
      eetStdDev: selectedMachine.eetStdDev || {},
    });
    setEditMode(false);
  };

  const handleChange = (field, value) => {
    setEditedMachine((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  if (editMode) {
    return (
      <div className="space-y-4">
        <h3 className="text-lg font-semibold text-gray-800 mb-4">
          Edit Machine Properties
        </h3>

        <PresetPicker />

        <div className="border-b pb-4 space-y-2">
          <label htmlFor="machine-local-policy" className="block text-sm font-semibold text-gray-700">
            Local Scheduling Policy
          </label>
          <select
            id="machine-local-policy"
            value={editedMachine.localSchedulingPolicy}
            onChange={(event) => handleChange("localSchedulingPolicy", event.target.value)}
            className="w-full border px-3 py-2 text-sm rounded"
          >
            {LOCAL_POLICY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <p className="text-xs text-gray-600">This machine chooses its next task from its own queue of assigned tasks using this policy. The load balancer controls which tasks are assigned to the machine. Each machine executes one task at a time.</p>
          <p className="text-xs text-gray-600">{LOCAL_POLICY_OPTIONS.find((option) => option.value === editedMachine.localSchedulingPolicy)?.description}</p>
          {editedMachine.localSchedulingPolicy === "RR" && (
            <div>
              <label htmlFor="machine-local-interval" className="block text-sm font-semibold text-gray-700 mb-1">
                Time Slice (s)
              </label>
              <NumberInput
                id="machine-local-interval"
                min="0.01" max="60" step="0.01"
                value={editedMachine.localTimeSliceSeconds}
                onChange={(event) => handleChange("localTimeSliceSeconds", event.target.value)}
                className="w-full border px-3 py-2 text-sm rounded"
              />
              <p className="mt-1 text-xs text-gray-500">0.01–60 seconds. Default: 0.1 s per turn. Switching tasks has no simulated overhead.</p>
            </div>
          )}
        </div>

        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">
            Name
          </label>
          <input
            type="text"
            value={editedMachine.name}
            onChange={(e) => handleChange("name", e.target.value)}
            className="w-full border px-3 py-2 text-sm rounded"
          />
        </div>

        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">
            Power (W)
          </label>
          <NumberInput
            type="number"
            value={editedMachine.power}
            onChange={(e) => handleChange("power", Number(e.target.value))}
            className="w-full border px-3 py-2 text-sm rounded"
          />
        </div>

        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">
            Idle Power (W)
          </label>
          <NumberInput
            type="number"
            value={editedMachine.idle_power}
            onChange={(e) => handleChange("idle_power", Number(e.target.value))}
            className="w-full border px-3 py-2 text-sm rounded"
          />
        </div>

        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">
            Power Source
          </label>
          <select
            value={editedMachine.energySource}
            onChange={(e) => handleChange("energySource", e.target.value)}
            className="w-full border px-3 py-2 text-sm rounded"
          >
            <option value="Grid-Powered">Grid-Powered</option>
            <option value="Battery">Battery</option>
            <option value="Solar">Solar</option>
            <option value="Other">Other</option>
          </select>
        </div>

        {editedMachine.energySource === "Battery" && (
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-1">
              Battery Capacity (J)
            </label>
            <NumberInput
              type="number"
              min="0"
              step="any"
              value={editedMachine.batteryCapacityJ}
              onChange={(e) =>
                handleChange(
                  "batteryCapacityJ",
                  nonNegativeNumberDraft(e.target.value),
                )
              }
              className="w-full border px-3 py-2 text-sm rounded"
            />
          </div>
        )}

        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">
            Processing Energy Rate (J/KB)
          </label>
          <NumberInput
            type="number"
            min="0"
            step="any"
            value={editedMachine.processingEnergyPerKbJ}
            onChange={(e) =>
              handleChange(
                "processingEnergyPerKbJ",
                nonNegativeNumberDraft(e.target.value),
              )
            }
            className="w-full border px-3 py-2 text-sm rounded"
          />
          <p className="mt-1 text-xs text-gray-500">
            Processing energy equals this rate multiplied by the task data size.
          </p>
        </div>

        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">
            Replicas
          </label>
          <NumberInput
            type="number"
            min="1"
            value={editedMachine.replicas}
            onChange={(e) => handleChange("replicas", Number(e.target.value))}
            className="w-full border px-3 py-2 text-sm rounded"
          />
        </div>

        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">
            ($) Price / s
          </label>
          <NumberInput
            type="number"
            step="0.01"
            value={editedMachine.price}
            onChange={(e) => handleChange("price", Number(e.target.value))}
            className="w-full border px-3 py-2 text-sm rounded"
          />
        </div>

        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">
            ($) Cost
          </label>
          <div className="w-full border px-3 py-2 text-sm rounded bg-gray-100 text-gray-600">
            {editedMachine.cost !== undefined ? editedMachine.cost : "-"}
          </div>
        </div>

        {connectedIot.length > 0 ? (
          <div className="border-t pt-2 mt-4">
            <label className="block text-sm font-semibold text-gray-700 mb-2">
              Estimated Execution Times (normal distribution)
            </label>
            <table className="table-auto border-collapse border border-gray-300 w-full text-sm">
              <thead>
                <tr>
                  <th className="border px-2 py-1 bg-gray-100 text-left">
                    Task Type
                  </th>
                  <th className="border px-2 py-1 bg-gray-100">Mean (s)</th>
                  <th className="border px-2 py-1 bg-gray-100">Std. dev. (s)</th>
                </tr>
              </thead>
              <tbody>
                {connectedIot.map((iotNode) => (
                  <tr key={iotNode.id}>
                    <td className="border px-2 py-1 text-gray-600">
                      {iotNode.properties.task_type}
                    </td>
                    <td className="border px-2 py-1">
                      <NumberInput
                        type="number"
                        min="0.001"
                        step="any"
                        aria-label={`Mean execution time for ${iotNode.properties.task_type}`}
                        value={editedMachine.eet?.[sourceEetKey(iotNode.id)] ?? editedMachine.eet?.[iotNode.properties.task_type] ?? DEFAULT_EET_MEAN}
                        onChange={(e) =>
                          handleEETChange(
                            sourceEetKey(iotNode.id),
                            "eet",
                            e.target.value,
                          )
                        }
                        className="w-full border rounded px-1 py-0.5 text-center"
                      />
                    </td>
                    <td className="border px-2 py-1">
                      <NumberInput
                        type="number"
                        min="0"
                        step="any"
                        aria-label={`Execution time standard deviation for ${iotNode.properties.task_type}`}
                        value={editedMachine.eetStdDev?.[sourceEetKey(iotNode.id)] ?? editedMachine.eetStdDev?.[iotNode.properties.task_type] ?? DEFAULT_EET_STD_DEV}
                        onChange={(e) =>
                          handleEETChange(
                            sourceEetKey(iotNode.id),
                            "eetStdDev",
                            e.target.value,
                          )
                        }
                        className="w-full border rounded px-1 py-0.5 text-center"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-gray-500">
              Each task samples its actual run time from this normal distribution.
            </p>
          </div>
        ) : (
          <p className="border-t pt-3 text-sm text-gray-500">
            Connect an IoT device or user to this machine to configure its EET.
          </p>
        )}

        <div className="flex gap-2 mt-4">
          <button
            onClick={handleSave}
            className="bg-green-600 text-white px-4 py-2 rounded hover:bg-green-700"
          >
            Save
          </button>
          <button
            onClick={handleCancel}
            className="bg-gray-500 text-white px-4 py-2 rounded hover:bg-gray-600"
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PresetPicker />

      <div className="flex justify-between items-center">
        <h3 className="text-lg font-semibold text-gray-800">
          Machine Properties
        </h3>
        <button
          onClick={() => setEditMode(true)}
          className="bg-blue-600 text-white px-3 py-1 rounded text-sm hover:bg-blue-700"
        >
          Edit
        </button>
      </div>

      <div className="space-y-2">
        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">Local Scheduling Policy</label>
          <div className="w-full border px-3 py-2 text-sm rounded bg-gray-100">
            {LOCAL_POLICY_OPTIONS.find((option) => option.value === normalizeLocalPolicy(selectedMachine.localSchedulingPolicy))?.label}
          </div>
          <p className="mt-1 text-xs text-gray-500">{LOCAL_POLICY_OPTIONS.find((option) => option.value === normalizeLocalPolicy(selectedMachine.localSchedulingPolicy))?.description}</p>
          {normalizeLocalPolicy(selectedMachine.localSchedulingPolicy) === "RR" && <p className="mt-1 text-xs text-gray-600">Time slice: {normalizeLocalInterval(selectedMachine.localTimeSliceSeconds)} s</p>}
        </div>
        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">
            Name
          </label>
          <div className="w-full border px-3 py-2 text-sm rounded bg-gray-100">
            {selectedMachine.name || "-"}
          </div>
        </div>

        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">
            Power (W)
          </label>
          <div className="w-full border px-3 py-2 text-sm rounded bg-gray-100">
            {selectedMachine.power !== undefined ? selectedMachine.power : "-"}
          </div>
        </div>

        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">
            Idle Power (W)
          </label>
          <div className="w-full border px-3 py-2 text-sm rounded bg-gray-100">
            {selectedMachine.idle_power !== undefined
              ? selectedMachine.idle_power
              : "-"}
          </div>
        </div>

        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">
            Power Source
          </label>
          <div className="w-full border px-3 py-2 text-sm rounded bg-gray-100">
            {selectedMachine.energySource || "Grid-Powered"}
          </div>
        </div>

        {(selectedMachine.energySource || "Grid-Powered") === "Battery" && (
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-1">
              Battery Remaining / Capacity (J)
            </label>
            <div className="w-full border px-3 py-2 text-sm rounded bg-gray-100">
              {selectedMachine.batteryRemainingJ ?? selectedMachine.batteryCapacityJ ?? 100}
              {" / "}
              {selectedMachine.batteryCapacityJ ?? 100}
            </div>
          </div>
        )}

        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">
            Processing Energy Rate (J/KB)
          </label>
          <div className="w-full border px-3 py-2 text-sm rounded bg-gray-100">
            {machineProcessingEnergyRateJPerKb(selectedMachine)}
          </div>
        </div>

        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">
            Replicas
          </label>
          <div className="w-full border px-3 py-2 text-sm rounded bg-gray-100">
            {selectedMachine.replicas !== undefined
              ? selectedMachine.replicas
              : "-"}
          </div>
        </div>

        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">
            Price / s ($)
          </label>
          <div className="w-full border px-3 py-2 text-sm rounded bg-gray-100">
            $
            {selectedMachine.price !== undefined
              ? Number(selectedMachine.price).toFixed(2)
              : "0.00"}
          </div>
        </div>

        {/* EET per Task Type */}
        {connectedIot.length > 0 ? (
          <div className="border-t pt-2 mt-4">
            <label className="block text-sm font-semibold text-gray-700 mb-2">
              Est. Execution Time (normal distribution)
            </label>
            <table className="table-auto border-collapse border border-gray-300 w-full text-sm">
              <thead>
                <tr>
                  <th className="border px-2 py-1 bg-gray-100 text-left">
                    Task Type
                  </th>
                  <th className="border px-2 py-1 bg-gray-100">Mean (s)</th>
                  <th className="border px-2 py-1 bg-gray-100">Std. dev. (s)</th>
                </tr>
              </thead>
              <tbody>
                {connectedIot.map((iotNode) => (
                  <tr key={iotNode.id}>
                    <td className="border px-2 py-1 text-gray-600">
                      {iotNode.properties.task_type}
                    </td>
                    <td className="border px-2 py-1 text-center">
                      {getMachineEetMean(selectedMachine, iotNode.id, iotNode.properties.task_type)}
                    </td>
                    <td className="border px-2 py-1 text-center">
                      {getMachineEetStdDev(selectedMachine, iotNode.id, iotNode.properties.task_type)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="border-t pt-3 text-sm text-gray-500">
            Connect an IoT device or user to this machine to view its EET.
          </p>
        )}

        {/* Utilization and Cost Information */}
        <div className="border-t pt-2 mt-4">
          <label className="block text-sm font-semibold text-gray-700 mb-2">
            Simulation Results
          </label>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <span className="font-medium text-gray-600">
                Tasks Completed:
              </span>
              <div className="bg-blue-50 font-bold px-2 py-1 rounded">
                {selectedMachine.total_tasks || 0}
              </div>
            </div>

            <div>
              <span className="font-medium text-gray-600">
                Utilization Time:
              </span>
              <div className="bg-green-50 font-bold px-2 py-1 rounded">
                {(() => {
                  const d = formatUtilizationTime(
                    selectedMachine.utilization_time || 0,
                  );
                  return `${d.value} ${d.unit}`;
                })()}
              </div>
            </div>

            <div>
              <span className="font-medium text-gray-600">Total Cost:</span>
              <div className="bg-yellow-50 font-bold px-2 py-1 rounded">
                $
                {selectedMachine.total_cost
                  ? Number(selectedMachine.total_cost).toFixed(2)
                  : "0.00"}
              </div>
            </div>

            <div>
              <span className="font-medium text-gray-600">Total Energy:</span>
              <div className="bg-purple-50 font-bold px-2 py-1 rounded">
                {(() => {
                  const e = formatEnergy(
                    (Number(selectedMachine.energyConsumedJ) || 0) / 3_600_000,
                  );
                  return `${e.value} ${e.unit}`;
                })()}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default EditMachineProperties;
