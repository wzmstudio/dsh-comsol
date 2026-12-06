"""COMSOL API cookbook returned by the ``comsol_help`` tool.

Keep COMSOL 6.1 API guidance
concise for agent use with ``comsol_python``.
"""

TOPICS: dict[str, str] = {}

TOPICS["overview"] = """\
dsh-comsol workflow (verified on COMSOL 6.1):
1. comsol_model_new / comsol_model_open
2. build the model with comsol_python (geometry -> mesh -> physics+material -> study)
3. comsol_solve(mode="batch")  (real progress, cancellable; ~30 s COMSOL startup)
4. comsol_wait / comsol_job while it runs; comsol_image / comsol_field / comsol_table for results
5. comsol_model_save to keep the .mph

comsol_python keeps your variables between calls (a build can span several
calls).  `model`, `java` and `j` are refreshed on every call, so they always
point at the current model; a pre-defined `step(name, fn)` helper reports which
API step failed.

A new model is EMPTY: create the component yourself with
  j.modelNode().create("comp1")
Then build geometry/physics/material.  Recipes assume the component tag comp1;
check `comsol_status()["model"]["component_tags"]` and use
`j.component("<tag>")` if the model already has a different component tag.
`j.physics().create(type, geomTag)` needs the geometry tag as 3rd argument;
a 2-argument call raises a NullPointerException.

Use TAGS, never localized labels: comp1, geom1, mesh1, ht, mat1, std1, sol1.
Names like "Study 1"/"研究 1" are display labels and change with the UI language.
"""

TOPICS["geometry"] = r"""
2D:
  j = java
  j.modelNode().create("comp1")
  j.geom().create("geom1", 2)
  j.geom("geom1").lengthUnit("m")
  g = j.geom("geom1").feature()
  g.create("r1", "Rectangle"); j.geom("geom1").feature("r1").set("size", ["0.2","0.1"])
  g.create("c1", "Circle");    j.geom("geom1").feature("c1").set("r", "0.02"); j.geom("geom1").feature("c1").set("pos", ["0.1","0.05"])
  g.create("uni1", "Union");   j.geom("geom1").feature("uni1").selection("input").set(["r1","c1"])
  j.geom("geom1").run()
3D:
  j.geom().create("geom1", 3)
  g.create("blk1", "Block"); j.geom("geom1").feature("blk1").set("size", ["0.1","0.1","0.1"])
  g.create("cyl1", "Cylinder"); j.geom("geom1").feature("cyl1").set("r","0.02"); j.geom("geom1").feature("cyl1").set("h","0.1")
  difference: g.create("dif1","Difference"); j.geom("geom1").feature("dif1").selection("input").set(["blk1"]); j.geom("geom1").feature("dif1").selection("input2").set(["cyl1"])
Build the sequence in order and finish with j.geom("geom1").run().
"""

TOPICS["physics_heat"] = r"""
Heat transfer (2D example):
  j.physics().create("ht", "HeatTransfer", "geom1")
  j.physics("ht").selection().all()                 # all domains
  j.physics("ht").feature().create("temp1", "TemperatureBoundary", 1)   # 2D boundary = edge (dim 1)
  j.physics("ht").feature("temp1").selection().set([1])                 # see boundary numbering below
  j.physics("ht").feature("temp1").set("T0", "293.15[K]")
  j.physics("ht").feature().create("hf1", "HeatFluxBoundary", 1)
  j.physics("ht").feature("hf1").selection().set([4])
  j.physics("ht").feature("hf1").set("q0", "1e5[W/m^2]")

BOUNDARY NUMBERING IS NOT OBVIOUS — verify with comsol_entities() before you
assign a boundary condition.  For a plain 2D rectangle created from (0,0) to
(L,H) the final-entity order on this COMSOL 6.1 is:
   1 = left (x=0), 2 = bottom (y=0), 3 = top (y=H), 4 = right (x=L)
(measured, not assumed).  Object-local selections like
`measure().selection().set("r1", 1, [i])` use a DIFFERENT order, so never use
them to decide which side a boundary is.

3D boundaries use dim 2: create("temp1", "TemperatureBoundary", 2).
Feature types can be listed: java.physics("ht").feature().tags()
"""

TOPICS["physics_other"] = r"""
Solid mechanics:  j.physics().create("solid", "SolidMechanics", "geom1")   # u,v,w
  fixed: feature().create("fix1","Fixed",1 or 2); load: create("bnd1","BoundaryLoad",dim)
Laminar flow:     j.physics().create("spf", "LaminarFlow", "geom1")       # u,v,w,p
  inlet: create("inl1","InletBoundary",1); set("U0in","0.01[m/s]") or set("U0in",["..."])
  outlet: create("out1","OutletBoundary",1)
Electric currents: j.physics().create("ec", "ElectricCurrents", "geom1")  # V
  terminal: create("term1","Terminal",1); ground: create("gnd1","Ground",1)
"""

TOPICS["material"] = r"""
  j.material().create("mat1", "Common", "comp1")     # 3rd arg is the COMPONENT tag in 6.1
  j.material("mat1").selection().all()
  p = j.material("mat1").propertyGroup("def")
  p.set("thermalconductivity", "400[W/(m*K)]")
  p.set("density", "8960[kg/m^3]")
  p.set("heatcapacity", "385[J/(kg*K)]")
  # solid: youngsmodulus, poissonsratio, thermalexpansioncoefficient
  # fluid: dynamicviscosity, density
Inspect existing properties with comsol_node(path="materials/mat1/propertyGroups/def").
"""

TOPICS["mesh"] = r"""
  j.mesh().create("mesh1", "geom1")
  j.mesh("mesh1").autoMeshSize(3)      # 1 = extremely fine ... 9 = extremely coarse
  j.mesh("mesh1").run()
Or: comsol_mesh() with the model open.  Use fine meshes only when needed; each
solve re-runs mesh + assembly, and batch startup dominates small models.

Large 3D meshes are the main timeout risk.  Build them asynchronously:
  comsol_mesh(background=True) -> job id
  comsol_job(job_id)           -> status/elapsed/stdout
  comsol_job_cancel(job_id)    -> queued jobs stop; a running COMSOL Java call
                                  cannot be interrupted, so cancel is cooperative.

Real statistics: MeshStatisticsImpl.getNumElem(String unit) and
getVolume/getMaxDimension(String unit) require a unit argument;
getNumVertex/getMinQuality/getMeanQuality do not.  getQualityDistr(int bins)
also requires a bin count. Comsol_mesh returns these stats for you.
"""

TOPICS["study"] = r"""
Stationary:
  j.study().create("std1")
  j.study("std1").create("stat", "Stationary")
Transient:
  j.study("std1").create("time", "Transient")
  j.study("std1").feature("time").set("tlist", "range(0,1,10)")
Parametric sweep (add inside the study, then solve once):
  j.study("std1").create("param", "Parametric")
  j.study("std1").feature("param").set("pname", ["q0"])
  j.study("std1").feature("param").set("plistarr", ["1e5 2e5 4e5"])
  j.study("std1").feature("param").set("punit", ["W/m^2"])
Let COMSOL create the solver sequence by running the study (comsol_solve does
this); do not create sol1 manually unless you run sol1 yourself.
"""

TOPICS["parameters"] = r"""
Global parameters:
  j.param().set("L", "0.2[m]"); j.param().set("T0", "293.15[K]")
  j.param().descr("L", "plate length")
Use comsol_params to read (expressions + evaluated values) and
comsol_set_params({"L": "0.3[m]"}) to change.  The tool classifies each
parameter's usage (geometry/mesh -> rebuild, physics/study -> re-solve) and now
WARNS when a parameter is not referenced anywhere: setting such a parameter
cannot change results.

To make a property follow a parameter (one step):
  comsol_parameterize(path="physics/ht/hf1", prop="q0", param="q0",
                      expression="1e5[W/m^2]")
This creates/updates the global parameter and binds the property to its name.
"""

TOPICS["solve"] = r"""
Use the tool layer, not python:
  comsol_solve(study="std1", mode="batch")     -> job id, real progress
  comsol_solve(study="std1", mode="inline")    -> fast, no progress stream
  comsol_wait(job_id)                          -> waits and returns result
  comsol_job_cancel(job_id)                    -> kills the batch process safely
Batch solves run in a separate comsolbatch process: the model session stays
responsive, progress is real, and cancelling cannot corrupt the session.
"""

TOPICS["results"] = r"""
  comsol_variables()                         -> evaluable expressions for this model
  comsol_image(expr="T", width=900)           -> PNG from COMSOL's own renderer (+stats)
  comsol_image(..., fixed_range=[280,400])    -> same colour scale across several images
  comsol_field(expr="T", time_index=...)      -> mesh points + values (sidebar 3D view)
  comsol_probe(["T"], [[0.0,0.05],[0.2,0.05]])-> values at explicit coordinates
  comsol_table(exprs=["T"], time_index=...)   -> CSV with real column headers
  comsol_eval(["T"], time_index=...)          -> min/max/mean of an expression
  comsol_entities()                           -> left/right/top boundary indices + bbox
  comsol_sweep("q0", ["1e5[W/m^2]","2e5[W/m^2]"]) -> one batch, per-case stats

COMSOL auto-scales plot colours per image, so two different runs can render
byte-identical PNGs; compare cases with comsol_eval/comsol_probe stats.
Datasets: COMSOL creates one dataset per solution; the tools automatically pick
the computed one, so use them instead of raw model.evaluate().
Time-dependent: comsol_times() lists the time values; time_index selects one.
"""

TOPICS["structural"] = r"""
Structural mechanics (3D, verified):
  j.physics().create("solid", "SolidMechanics", "geom1")
  j.physics("solid").selection().all()
  material: youngsmodulus "200e9", poissonsratio "0.3", density "7850"
  fixed:  j.physics("solid").feature().create("fix1", "Fixed", 2)         # 3D boundary = dim 2
          j.physics("solid").feature("fix1").selection().set([1])
  load:   j.physics("solid").feature().create("load1", "BoundaryLoad", 2)
          j.physics("solid").feature("load1").selection().set([19])
          j.physics("solid").feature("load1").set("LoadType", "TotalForce")   # NOT "Force"
          j.physics("solid").feature("load1").set("Ftot", ["F","0","0"])      # total force [N]
          # or per-area load: set("LoadType","ForceArea"); set("FperArea",[...])
          # valid LoadType values: ForceArea, TotalForce, FollowerPressure, Resultant
Results:
  comsol_eval(["solid.mises", "solid.disp"])     -> min/max/mean stress (Pa) and displacement (m)
  solid.mises is von Mises stress; compare to yield strength for a safety factor.
Holes / L-shapes: build primitives and boolean them:
  g.create("cyl1","Cylinder"); g.create("dif1","Difference")
  g.feature("dif1").selection("input").set(["b1"])
  g.feature("dif1").selection("input2").set(["cyl1"])
  g.feature("uni1").set("intbnd", False)    # remove internal boundaries -> ONE solid domain
Meshing: autoMeshSize(level) runs BACKWARDS vs intuition: 1 = finest, 9 = coarsest.
  For a few 10k elements use 2-3; level 4 can be very coarse (e.g. 3.6k tets).
  Sharp inner corners cause a stress singularity: peak stress keeps rising with mesh
  refinement; report the level and avoid quoting it as a design safety factor.
Multiple solutions: a model can hold a static solution and an eigenfrequency one.
  comsol_times() lists datasets with tags/kinds; pass dataset="dset2" (or label) to
  comsol_eval/comsol_field/comsol_table/comsol_probe/comsol_image when several exist.
"""

TOPICS["eigenfrequency"] = r"""
Modal / eigenfrequency analysis (verified):
  j.study().create("std1")
  j.study("std1").create("eig", "Eigenfrequency")
  from jpype import JInt
  j.study("std1").feature("eig").set("neigs", JInt(6))       # plain int is ambiguous -> JInt
  j.sol().create("sol1"); j.sol("sol1").study("std1")
  j.sol("sol1").createAutoSequence("std1"); j.sol("sol1").runAll()
Read frequencies with the expression "freq" (Hz):
  comsol_eval(["freq"], dataset="dset2")   -> stats + "modes": [all mode frequencies]
  comsol_table(["freq"])                   -> one column per mode
  comsol_sweep(param="Lp", values=[...], expr="freq")  -> per-case first_mode_hz
Note: model.sol(...).getPVals() returns zeros here — do not use it.
Eigenfrequency solves are fast (seconds); they still pay the ~30 s batch startup.
"""

TOPICS["heat_sink"] = r"""
Boundary heat transfer:
- Check domain counts after a Union. Remove internal boundaries only when the
  objects should form one domain with the same material and physics selections.
- Use BoundaryHeatSource with heatSourceType="HeatRate" and Pb for total
  power in W. The default Qb_input is a heat flux in W/m^2.
- For convective flux, use HeatFluxBoundary with
  HeatFluxType="ConvectiveHeatFlux"; set h and Text with explicit units.
- Set a geometry feature's size expression to use the model parameter before
  sweeping that parameter. Verify the rebuilt geometry and mesh for each value.
"""

TOPICS["cfd"] = r"""
Conjugate heat transfer / forced convection (verified flow interface):
  j.physics().create("spf", "LaminarFlow", "geom1")
  j.physics().create("ht", "HeatTransferInFluids", "geom1")
  inlet velocity:  create("inl1","InletBoundary",1)
    set("BoundaryCondition","Velocity"); set("U0in","0.1[m/s]")   # property is U0in
  outlet pressure:  create("out1","OutletBoundary",1)
    set("BoundaryCondition","Pressure"); set("p0","0[Pa]")
  inlet temperature: this is a HEAT TRANSFER feature, not a flow one:
    j.physics("ht").feature().create("tin1","TemperatureBoundary",1)
    j.physics("ht").feature("tin1").selection().set([1]); set("T0","293.15[K]")
  heating: BoundaryHeatSource on the wall with heatSourceType="HeatRate", Pb="<W>",
           Qb_input="0[W/m^2]".
  coupling: j.multiphysics().create("nitf","NonIsothermalFlow","geom1")
  Fluid properties via material def: density 1.2, dynamicviscosity 1.8e-5,
  thermalconductivity 0.026, heatcapacity 1005 (air, SI).
Results: T, p, spf.U (velocity magnitude). A 2D 0.2x0.05 m channel with 10 W wall
heat and inlet 0.1 m/s solves in ~seconds after the usual ~30 s batch startup.
"""

TOPICS["thermal_stress"] = r"""
Thermal expansion / thermal stress (verified coupling):
  physics SolidMechanics (all domains) + HeatTransfer (all domains)
  coupling: j.multiphysics().create("te1","ThermalExpansion","geom1")
  material: youngsmodulus/poissonsratio/density + thermalconductivity/heatcapacity,
            thermalexpansioncoefficient (e.g. 1.23e-5 [1/K] for steel).
  temperature field: TemperatureBoundary / HeatFluxBoundary / convective heat flux.
  fixed constraint on one face; other faces free to expand.
  Stationary or transient study.  Results: solid.mises, solid.disp, T.
  ThermalExpansion is the coupling name; ThermalStress/Thermoelasticity do NOT exist
  in this license.
"""

TOPICS["pitfalls"] = r"""
- Boundary numbering is not obvious: for a 2D rectangle 1=left, 2=bottom,
  3=top, 4=right on the final geometry.  Call comsol_entities() and verify.
- A new model is empty; create the component tag first (j.modelNode().create("comp1"))
  and pass the geometry tag to physics().create(type, geomTag).  A different
  component tag in an existing model requires j.component("<tag>") paths.
- Feature creation needs the right entity dimension: 2D boundaries=1, 3D boundaries=2,
  domains=2 (2D) / 3 (3D).  "Cannot create feature in the specified element dimension"
  means the Edim argument is wrong.
- material().create(tag, "Common", "comp1") takes the COMPONENT tag; "geom1" fails with
  "Unknown component".
- Integer properties raise "Ambiguous overloads found for set(str,int)" when passed a
  plain Python int.  Wrap with jpype.JInt(...) / JDouble(...); comsol_set_node does this
  automatically.
- Creating sol1 manually and then solving the study makes COMSOL add a second solution;
  select a dataset explicitly (dataset="dset1") when a model has several solutions.
- model.evaluate() without a dataset uses the default dataset, which may be an uncomputed
  solver sequence.  Use comsol_eval/comsol_field/comsol_image instead.
- Parameters with units must carry them ("2e5[W/m^2]"), otherwise COMSOL uses base units.
- A parameter that no property references changes nothing.  comsol_set_params warns;
  bind it with comsol_parameterize(path, prop, param, expression).
- Transient solves: comsol_eval(time_index=...) accepts 0-based indices, "last"/-1 and
  "all"; comsol_table(time_index="all") gives one column per step.  A parameter sweep
  over a transient study reports statistics at the LAST time step (the tool does not
  infer another instant); evaluate the output model with time_index to inspect others.
- Heat transfer boundary enums: HeatFluxBoundary accepts HeatFluxType
  "GeneralInwardHeatFlux" (property q0, W/m^2) and "ConvectiveHeatFlux" (h, Text);
  "GeneralSource" is invalid here (it belongs to other features).  Initial temperature
  is the property "Tinit" (not "T").
- comsol_python returns only what the code prints; a value left in a variable is not
  sent back.  Use print(...) or json.dumps(...).
- comsol_python keeps variables between calls and refreshes model/java/j.  On error the
  partial stdout is included.
- autoMeshSize(level): 1 = finest, 9 = coarsest.  Level 4 can be very coarse.
- Eigenfrequency datasets: comsol_eval only supports "freq" there (returns modes);
  use comsol_image(mode_index=N) for a mode shape.  Do not pass time_index to eigen.
- comsol_node paths for materials are `materials/mat1/def` (the property group node is
  named `def`; `materials/mat1/propertyGroups/def` does not exist in the tree).
- Saving over the file COMSOL currently has open is safe now; a file locked by COMSOL
  Desktop gives an explicit error instead of WinError 32.
- Long solves should be saved first (comsol_model_save) or recovered from the batch
  output file under jobs/<id>/output.mph if the session restarts.
- Property/method names are case sensitive; inspect with comsol_node and
  java.<section>().feature().tags().
- A solve locks the model (jobs busy): parameter/model edits return 409 until it finishes.
- A long Python/mesh request can exceed the 900 s MCP timeout; the daemon may still be
  running it. Use comsol_python(background=True) / comsol_mesh(background=True) and poll
  comsol_job(id); do not resubmit while comsol_status says busy.
- 3D mesh build on a 2-core licence can take 10-30 min; save the model first and use a
  background job. Avoid sharp wedges (<30 deg) between thin plates and supports.
- MeshStatistics: getNumElem(String type/unit), getVolume(String), getMaxDimension(String)
  need arguments; getNumVertex/getMinQuality/getMeanQuality take none; getQualityDistr(int)
  needs a bin count.
- Periodic flow: add exactly one PressurePointConstraint in the far field; a closed periodic
  unit cell otherwise has an indeterminate pressure level.
- One-way FSI: apply pressure/load to the windward face only; applying equal pressure to both
  sides of a thin plate cancels and produces a false ~zero displacement.
- Geometry Rotate's `rot` property is in DEGREES, not radians.
- Python scripts saved on Windows may start with U+FEFF; read with encoding='utf-8-sig'
  (comsol_python(file=...) does this) instead of exec(open(...).read()).
- Also see "results" (image scaling, CSV headers, probes, sweeps), "structural",
  "eigenfrequency", "heat_sink", "cfd" and "thermal_stress".
"""

def help_text(topic: str | None = None, max_chars: int = 7000) -> str:
    if topic:
        key = topic.strip().lower()
        if key in TOPICS:
            return TOPICS[key][:max_chars]
        matches = [k for k in TOPICS if key in k or k in key]
        if matches:
            return "\n\n".join(f"# {k}\n{TOPICS[k]}" for k in matches)[:max_chars]
        return (f"Unknown topic '{topic}'. Available: "
                + ", ".join(sorted(TOPICS))
                + "\n\n" + TOPICS["overview"])
    sections = [TOPICS["overview"], TOPICS.get("pitfalls", "")]
    return "\n\n".join(sections)[:max_chars]


TOPICS["mesh_3d"] = r"""
Three-dimensional meshing:
- Check narrow gaps and small-angle intersections before refining the mesh.
- Set a global Size plus local Size features on obstacle boundaries AND on the
  thin solid domain; otherwise the volume mesh cannot see the plate thickness.
- Add FreeTet last, after any BndLayer.  If a boundary-layer feature collapses,
  remove it and rebuild the FreeTet rather than stacking features.
- Long build -> comsol_mesh(background=True), then comsol_job(id).  An inline
  call is capped at 900 s; a timed-out HTTP request does NOT stop COMSOL, so do
  not resubmit the same build blindly.
- Read stats only through real methods: st.getNumElem("tet") needs a type/unit
  string, st.getNumVertex(), st.getMinQuality(), st.getMeanQuality(); do not
  guess getMaxDimension() with no arguments.
- Always save the model BEFORE a long mesh/solve: comsol_model_save(path=...).
"""

TOPICS["cfd_periodic"] = r"""
Periodic flow:
- Use a PeriodicFlowCondition on the upstream/downstream pair, driven by mass
  flow (mdot or average velocity). Do NOT add inlet/outlet on those boundaries.
- The periodic pair plus slip walls and a no-slip ground makes pressure level
  indeterminate. Add one PressurePointConstraint in the far field, otherwise
  the solver can fail to converge. Apply the relevant wall or symmetry
  conditions on the other boundaries. Match near-wall mesh resolution to the
  turbulence model and compare results under mesh refinement.
- Validate mass conservation (integral of rho*u.n) and momentum balance
  (pressure drop x area vs wall force) before trusting the field.
- Long mesh/solve: comsol_mesh(background=True) / comsol_solve(mode='batch').
"""

TOPICS["one_way_fsi"] = r"""
One-way FSI: CFD pressure -> structural model (fixed geometry):
- Export only the WINDWARD face pressure, or compute the net normal load. If
  you apply the same pressure to both sides of a thin plate the loads cancel
  and you get a meaningless ~0 displacement; this is the classic mistake.
- In the structural component apply a BoundaryLoad / FollowerPressure on that
  one face selection; do not use a uniform pressure on all exterior faces.
- If pressure is interpolated from another solution/dataset, make sure the
  study actually has a computed solution and use the correct dataset/solution
  tag; an uncomputed default dataset gives "solution has not been computed".
- Check the result against a hand estimate (cantilever strip delta ~ p L^4 /
  (8 E I) order of magnitude).
- Structural outputs: solid.disp / solid.mises; fix the base, not the whole mount.
"""

TOPICS["debugging"] = r"""
When a raw COMSOL Java call fails, identify the API contract instead of retrying:
- "Ambiguous overloads found for set(str,int)": wrap integer/array values with
  jpype.JInt(...), JDouble(...), or pass Java arrays/lists explicitly.
- "Unknown property": inspect the node with comsol_node(path=...); property names
  are case-sensitive and differ per feature type. For materials the group is
  materials/mat1/def, not .../propertyGroups/def.
- "Unknown feature ID X#ForceCalculation": ForceCalculation is only available on
  X/Y/Z cuts in this API; use a boundary integration/selection instead.
- "array index out of bounds" from result numerical nodes usually means calling
  getData() with the wrong dataset/expression count; inspect tags with
  j.result().numerical().tags() and recreate the node.
- "The solution has not been computed": select a computed dataset (comsol_times)
  or solve first; model.evaluate() on an uncomputed solver sequence is not data.
- To discover exact overloads, use Java reflection:
    for m in obj.getClass().getMethods(): print(m.getName(), m.getParameterTypes())
- Large Python scripts: execute a UTF-8-SIG file with comsol_python(file=...)
  (tolerates the BOM that broke exec(open(...).read())), and use
  comsol_python(..., background=True) for >10 min work.
- On an inline 900 s timeout the daemon may still be busy. Call comsol_status,
  wait, and use the background job path next time; do not restart blindly.
"""
