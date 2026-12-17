import React, { useState, useRef, useEffect } from "react";
import { useGlobalState } from "../context/GlobalStates";
import * as localStore from "../utils/localStore";
import { VscFiles } from "react-icons/vsc";
import {
  MdAdd,
  MdDeleteOutline,
  MdSave,
  MdSaveAs,
  MdClose,
  MdUploadFile,
  MdDownload,
  MdFolderOpen,
} from "react-icons/md";
import "../assets/saveload.css";
import { colorMemory } from "./Task";
import { sourceTaskColorKey } from "../utils/taskColors";
import { createWorkspaceArchive, readWorkspaceFile, validateWorkspace } from "../utils/workspaceArchive";
import { downloadBlob } from "../utils/downloadBlob";
import { syncDeviceNodes } from "../utils/syncDeviceNodes";
import { normalizeBatchIntervalSeconds, normalizeSchedulingMode } from "../utils/scheduling";

const TASK_COLOR_NAME_TO_INDEX = {
  Slate: 0,
  Sky: 1,
  Teal: 2,
  Emerald: 3,
  Violet: 4,
  Rose: 5,
  Amber: 6,
  Fuchsia: 7,
};

function workspaceBaseName(name) {
  return name.trim().replace(/\.(zip|json)$/i, "") || "workspace";
}

export default function FlowSaveLoadPanel() {
  const {
    nodes,
    edges,
    setNodes,
    setEdges,
    machines,
    iot,
    setMachines,
    setIot,
    workspaces,
    setWorkspaces,
    setLoadBalancers,
    workloadFileName,
    setWorkloadFileName,
    workloadTableData,
    setWorkloadTableData,
    workloadFileUploaded,
    setWorkloadFileUploaded,
    profilingFileName,
    setProfilingFileName,
    profilingTableData,
    setProfilingTableData,
    profilingFileUploaded,
    setProfilingFileUploaded,
    configFileName,
    setConfigFileName,
    configFileUploaded,
    setConfigFileUploaded,
    machineConfig,
    setMachineConfig,
    taskTypes,
    setTaskTypes,
    scenarioRows,
    setScenarioRows,
    generateMachineConfig,
    stopSimulationWorker,
    setIsRunning,
    setShowSidebar,
    policyAlias,
    setPolicyAlias,
    policyRecipes,
    setPolicyRecipes,
    deadlinePolicy,
    setDeadlinePolicy,
    schedulingMode,
    setSchedulingMode,
    batchIntervalSeconds,
    setBatchIntervalSeconds,
    simulationSeed,
    setSimulationSeed,
    simulationRunCount,
    setSimulationRunCount,
    simulationSeeds,
    setSimulationSeeds,
    setBatchRunResults,
    fitWorkspace,
  } = useGlobalState();
  const [open, setOpen] = useState(false);
  const [activeSection, setActiveSection] = useState("open");
  const [files, setFiles] = useState([]);
  const [selectedFile, setSelectedFile] = useState("");
  const [newFileName, setNewFileName] = useState("");
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [status, setStatus] = useState(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const statusTimer = useRef(null);
  const fileInputRef = useRef(null);

  const notify = (msg, error = false) => {
    clearTimeout(statusTimer.current);
    setStatus({ msg, error });
    statusTimer.current = setTimeout(() => setStatus(null), 3000);
  };

  const openPanel = () => {
    setOpen(true);
    setActiveSection("open");
    fetchFiles();
  };

  const closePanel = () => {
    setOpen(false);
    setConfirmClear(false);
    setStatus(null);
  };

  // Close on ESC
  useEffect(() => {
    const handleKey = (e) => {
      if (e.key === "Escape") closePanel();
    };
    if (open) window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open]);

  // ── Color memory helpers ──────────────────────────────────────────────────

  const getDerivedTaskColorMemory = (iots = []) => {
    const derived = {};
    iots.forEach((iotEntry) => {
      const taskType = iotEntry?.properties?.task_type ?? iotEntry?.name;
      if (!taskType) return;
      const colorName = iotEntry?.properties?.taskColor ?? "Slate";
      const idx = TASK_COLOR_NAME_TO_INDEX[colorName];
      if (idx !== undefined) {
        derived[taskType] = idx;
        if (iotEntry?.id !== undefined && iotEntry?.id !== null) {
          derived[sourceTaskColorKey(iotEntry.id)] = idx;
        }
      }
    });
    return derived;
  };

  const normalizeTaskColorMemory = (memory = {}) => {
    const normalized = {};
    Object.entries(memory || {}).forEach(([taskType, idx]) => {
      const parsed = Number(idx);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 7) return;
      normalized[taskType] = parsed;
    });
    return normalized;
  };

  const getPersistedTaskColorMemory = (iots = []) => ({
    ...getDerivedTaskColorMemory(iots),
    ...normalizeTaskColorMemory(colorMemory),
  });

  const restoreTaskColorMemory = (iots = [], loadedMemory = {}) => {
    const merged = {
      ...getDerivedTaskColorMemory(iots),
      ...normalizeTaskColorMemory(loadedMemory),
    };
    Object.keys(colorMemory).forEach((k) => delete colorMemory[k]);
    Object.assign(colorMemory, merged);
    window.dispatchEvent(new Event("taskColorChanged"));
  };

  // ── File operations ───────────────────────────────────────────────────────

  const fetchFiles = async () => {
    try {
      const keys = await localStore.listStates();
      setFiles(keys);
    } catch (err) {
      console.error("Error fetching files:", err);
    }
  };

  function getWorkspaceData() {
    return {
      nodes,
      edges,
      machines,
      iot,
      workspaces,
      workloadFileName,
      workloadTableData,
      workloadFileUploaded,
      profilingFileName,
      profilingTableData,
      profilingFileUploaded,
      configFileName,
      configFileUploaded,
      machineConfig: machineConfig || generateMachineConfig(machines, taskTypes),
      taskTypes,
      scenarioRows,
      policyAlias,
      policyRecipes,
      deadlinePolicy,
      schedulingMode,
      batchIntervalSeconds,
      simulationSeed,
      simulationRunCount,
      simulationSeeds,
      colorMemory: getPersistedTaskColorMemory(iot),
    };
  }

  const saveAs = async () => {
    if (!newFileName.trim()) {
      return notify("Enter a filename", true);
    }
    const filename = workspaceBaseName(newFileName) + ".zip";
    try {
      await localStore.saveAs(filename, getWorkspaceData());
      notify("Saved as " + filename);
      fetchFiles();
      setNewFileName("");
      setSelectedFile(filename);
      setActiveSection("open");
    } catch (err) {
      notify("Save failed: " + err.message, true);
    }
  };

  const save = async () => {
    if (!selectedFile) {
      return notify("Select a file first from Open", true);
    }
    try {
      await localStore.saveState(selectedFile, getWorkspaceData());
      notify("Saved to " + selectedFile);
      fetchFiles();
    } catch (err) {
      notify("Save failed: " + err.message, true);
    }
  };

  function restoreWorkspace(data, filename) {
    const machineNodes = syncDeviceNodes(data.nodes, data.machines);
    const allNodes = syncDeviceNodes(machineNodes, data.iot, true);
    const balancerIds = [];
    for (const node of allNodes) {
      if (node.type === "LBNode") {
        balancerIds.push(node.id);
      }
    }

    stopSimulationWorker();
    setIsRunning(false);
    setShowSidebar(false);
    setBatchRunResults([]);
    setNodes(allNodes);
    setEdges(data.edges);
    setMachines(data.machines);
    setIot(data.iot);
    setWorkspaces(data.workspaces ?? []);
    setLoadBalancers(balancerIds);
    setWorkloadFileName(data.workloadFileName ?? "");
    setWorkloadTableData(data.workloadTableData ?? []);
    setWorkloadFileUploaded(data.workloadFileUploaded ?? false);
    setProfilingFileName(data.profilingFileName ?? "");
    setProfilingTableData(data.profilingTableData ?? []);
    setProfilingFileUploaded(data.profilingFileUploaded ?? false);
    setConfigFileName(data.configFileName ?? "");
    setConfigFileUploaded(data.configFileUploaded ?? false);
    setMachineConfig(data.machineConfig || []);
    setTaskTypes(data.taskTypes ?? []);
    setScenarioRows(data.scenarioRows ?? []);
    setPolicyRecipes(data.policyRecipes);
    setSchedulingMode(normalizeSchedulingMode(data.schedulingMode));
    setBatchIntervalSeconds(normalizeBatchIntervalSeconds(data.batchIntervalSeconds));
    setPolicyAlias(data.policyAlias ?? "FCFS");
    if (data.deadlinePolicy === "continue") {
      setDeadlinePolicy("continue");
    } else {
      setDeadlinePolicy("drop");
    }
    setSimulationSeed(data.simulationSeed ?? "");
    setSimulationRunCount(data.simulationRunCount ?? 1);
    setSimulationSeeds(data.simulationSeeds ?? [data.simulationSeed ?? ""]);
    restoreTaskColorMemory(data.iot, data.colorMemory);
    setSelectedFile(filename);
    setNewFileName("");
  }

  const load = async (filename) => {
    try {
      const saved = await localStore.loadState(filename);
      if (!saved) {
        return notify("No data found.", true);
      }
      restoreWorkspace(validateWorkspace(saved), filename);
      fitWorkspace();
      closePanel();
    } catch (err) {
      notify("Load failed: " + err.message, true);
    }
  };

  const deleteFile = async (fileToDelete) => {
    const target = fileToDelete || selectedFile;
    if (!target) return notify("Select a file to delete", true);
    try {
      await localStore.deleteState(target);
      notify("Deleted " + target);
      fetchFiles();
      setSelectedFile("");
    } catch (err) {
      notify("Delete failed: " + err.message, true);
    }
  };

  const exportWorkspace = async () => {
    const filename = workspaceBaseName(newFileName.trim() || selectedFile) + ".zip";
    setExporting(true);
    try {
      const archive = await createWorkspaceArchive(getWorkspaceData());
      downloadBlob(archive, filename);
      notify("Exported " + filename);
    } catch (err) {
      notify("Export failed: " + err.message, true);
    } finally {
      setExporting(false);
    }
  };

  const importWorkspace = async (file) => {
    if (!file || importing) {
      return;
    }
    setImporting(true);
    try {
      const data = await readWorkspaceFile(file);
      await localStore.saveAs(file.name, data);
      restoreWorkspace(data, file.name);
      await fetchFiles();
      setActiveSection("open");
      notify("Imported " + file.name);
    } catch (err) {
      notify("Import failed: " + err.message, true);
    } finally {
      setImporting(false);
    }
  };

  const handleFileSelect = (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    importWorkspace(file);
  };

  const handleDrop = (event) => {
    event.preventDefault();
    importWorkspace(event.dataTransfer.files[0]);
  };

  const handleClearWorkspace = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    restoreWorkspace({ nodes: [], edges: [], machines: [], iot: [], policyRecipes: [] }, "");
    setConfirmClear(false);
    closePanel();
  };

  // ── Nav items ─────────────────────────────────────────────────────────────

  const navItems = [
    { id: "open", label: "Open", icon: <MdFolderOpen size={16} /> },
    { id: "saveAs", label: "Save As", icon: <MdSaveAs size={16} /> },
    { id: "save", label: "Save", icon: <MdSave size={16} /> },
    { id: "import", label: "Import", icon: <MdUploadFile size={16} /> },
    { id: "export", label: "Export", icon: <MdDownload size={16} /> },
  ];

  // ── Content sections ──────────────────────────────────────────────────────

  const renderContent = () => {
    switch (activeSection) {
      case "open":
        return (
          <div className="bs-content-inner">
            <h2 className="bs-content-title">Open</h2>
            <p className="bs-content-subtitle">
              Select a saved simulation to load onto the canvas.
            </p>
            {files.length === 0 ? (
              <p className="bs-empty">
                No saved simulations yet. Use Save As to create one.
              </p>
            ) : (
              <ul className="bs-file-list">
                {files.map((file) => (
                  <li
                    key={file}
                    className={`bs-file-item${selectedFile === file ? " selected" : ""}`}
                    onClick={() => setSelectedFile(file)}
                  >
                    {confirmDelete === file ? (
                      <>
                        <span className="bs-confirm-text">
                          Are you sure you want to delete{" "}
                          <strong>{file}</strong>?
                        </span>
                        <div className="bs-file-actions">
                          <button
                            className="bs-file-btn bs-btn-delete"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteFile(file);
                              setConfirmDelete(null);
                            }}
                          >
                            Delete
                          </button>
                          <button
                            className="bs-file-btn bs-btn-cancel"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDelete(null);
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="bs-file-info">
                          <VscFiles size={14} className="bs-file-icon" />
                          <span className="bs-file-name">{file}</span>
                        </div>
                        <div className="bs-file-actions">
                          <button
                            className="bs-file-btn bs-btn-load bs-btn-load-lg"
                            onClick={(e) => {
                              e.stopPropagation();
                              load(file);
                            }}
                          >
                            Open
                          </button>
                          <button
                            className="bs-file-btn bs-btn-delete"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDelete(file);
                            }}
                            title="Delete"
                          >
                            <MdDeleteOutline size={13} />
                          </button>
                        </div>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );

      case "save":
        return (
          <div className="bs-content-inner">
            <h2 className="bs-content-title">Save</h2>
            <p className="bs-content-subtitle">
              {selectedFile
                ? `Overwrite "${selectedFile}" with the current workspace.`
                : "Select a file from Open first, or use Save As to create a new one."}
            </p>
            {selectedFile && (
              <div className="bs-selected-file">
                <VscFiles size={14} /> {selectedFile}
              </div>
            )}
            <button
              className="bs-action-btn bs-btn-primary"
              onClick={save}
              disabled={!selectedFile}
            >
              <MdSave size={15} /> Save
            </button>
          </div>
        );

      case "saveAs":
        return (
          <div className="bs-content-inner">
            <h2 className="bs-content-title">Save As</h2>
            <p className="bs-content-subtitle">
              Save the current workspace as a new simulation file.
            </p>
            <label className="bs-label">Filename</label>
            <input
              className="bs-input"
              type="text"
              placeholder="e.g. hospital_icu"
              value={newFileName}
              onChange={(e) => setNewFileName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") saveAs();
              }}
            />
            <button className="bs-action-btn bs-btn-primary" onClick={saveAs}>
              <MdSaveAs size={15} /> Save As
            </button>
          </div>
        );

      case "import":
        return (
          <div className="bs-content-inner">
            <h2 className="bs-content-title">Import</h2>
            <p className="bs-content-subtitle">
              Open a workspace ZIP to restore the simulation and its policies. Older JSON workspaces also open here.
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,.json"
              disabled={importing}
              style={{ display: "none" }}
              onChange={handleFileSelect}
            />
            <button
              className="bs-action-btn bs-btn-primary"
              onClick={() => fileInputRef.current.click()}
              disabled={importing}
            >
              <MdUploadFile size={15} /> Choose File
              {importing && " (importing…)"}
            </button>
            <div
              className="bs-drop-zone"
              onDrop={handleDrop}
              onDragOver={(e) => e.preventDefault()}
              onClick={() => fileInputRef.current.click()}
            >
              <MdUploadFile size={28} className="bs-drop-icon" />
              <span>Or drop a .zip or .json file here</span>
            </div>
          </div>
        );

      case "export":
        return (
          <div className="bs-content-inner">
            <h2 className="bs-content-title">Export</h2>
            <p className="bs-content-subtitle">
              Download the workspace and its JavaScript policy files together in one ZIP.
            </p>
            <label className="bs-label" htmlFor="workspace-export-name">Filename (optional)</label>
            <input
              id="workspace-export-name"
              className="bs-input"
              type="text"
              placeholder={workspaceBaseName(selectedFile)}
              value={newFileName}
              onChange={(e) => setNewFileName(e.target.value)}
            />
            <button
              className="bs-action-btn bs-btn-primary"
              onClick={exportWorkspace}
              disabled={exporting}
            >
              <MdDownload size={15} /> Download ZIP
              {exporting && " (preparing…)"}
            </button>
          </div>
        );

      default:
        return null;
    }
  };

  let statusClassName = "bs-content-inner bs-status bs-status-ok";
  if (status?.error) {
    statusClassName = "bs-content-inner bs-status bs-status-error";
  }

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <>
      <button onClick={openPanel} className="text-2l hover:underline">
        File
      </button>

      {open && (
        <div className="bs-overlay" onClick={closePanel}>
          <div className="bs-panel" onClick={(e) => e.stopPropagation()}>
            {/* Left nav */}
            <div className="bs-nav">
              <div className="bs-nav-top">
                <button className="bs-back-btn" onClick={closePanel}>
                  <MdClose size={16} /> Close
                </button>
                <div className="bs-nav-divider" />
                <button
                  className={`bs-nav-item${confirmClear ? " bs-nav-danger confirming" : ""}`}
                  onClick={handleClearWorkspace}
                  title="Start a new workspace by clearing the current one"
                >
                  <MdAdd size={16} />
                  {confirmClear ? "Click again to confirm" : "New"}
                </button>
                {navItems.map((item) => (
                  <button
                    key={item.id}
                    className={`bs-nav-item${activeSection === item.id ? " active" : ""}`}
                    onClick={() => {
                      setConfirmClear(false);
                      setActiveSection(item.id);
                    }}
                  >
                    {item.icon}
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Content area */}
            <div className="bs-content">
              {renderContent()}
              {status && (
                <div role="status" className={statusClassName}>
                  {status.msg}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
