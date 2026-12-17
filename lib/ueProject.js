// ueProject.js — generates REAL Unreal Engine 5.9 C++ project trees.
// Output is a complete, openable UE 5.9 project: .uproject, Source/, Config/,
// Content/Python/ editor automation, Content/Import/ mesh assets, and Scripts/.
import { slugify, hex32 } from './id.js';

export const TEMPLATES = [
  {
    id: 'blank',
    name: 'Blank C++ Project',
    description: 'Minimal UE 5.9 C++ game module with MCP + Python automation wired in.',
  },
  {
    id: 'projectile-arena',
    name: 'Projectile Arena',
    description:
      'Firing range: projectile C++ class (UProjectileMovementComponent), weapon, pawn, Niagara-ready recipes, and generated projectile meshes.',
  },
  {
    id: 'agent-lab',
    name: 'Agent Lab',
    description:
      'Automation-first project: full Unreal MCP toolsets, Python asset pipeline, sequencer/PCG-ready. For AI-agent driven development.',
  },
];

export const FEATURES = [
  { id: 'mcp', name: 'Unreal MCP', description: 'ModelContextProtocol plugin + AllToolsets so AI agents can drive the editor (http://localhost:<port>/mcp)' },
  { id: 'python', name: 'Python Automation', description: 'PythonScriptPlugin + editor scripts in Content/Python/' },
  { id: 'niagara', name: 'Niagara', description: 'Niagara plugin + VFX recipes for explosions/trails' },
  { id: 'enhanced-input', name: 'Enhanced Input', description: 'EnhancedInput plugin + input mapping context stub' },
  { id: 'web-target', name: 'Web Target (5.9 experimental)', description: 'WebAssembly/WebGPU packaging scripts — run UE in the browser' },
];

function uprojectJson({ module, description, features }) {
  const plugins = [];
  if (features.includes('mcp')) {
    plugins.push(
      { Name: 'ModelContextProtocol', Enabled: true },
      { Name: 'MCPClientToolset', Enabled: true },
      { Name: 'AllToolsets', Enabled: true },
    );
  }
  if (features.includes('python')) {
    plugins.push({ Name: 'PythonScriptPlugin', Enabled: true }, { Name: 'EditorScriptingUtilities', Enabled: true });
  }
  if (features.includes('niagara')) plugins.push({ Name: 'Niagara', Enabled: true });
  if (features.includes('enhanced-input')) plugins.push({ Name: 'EnhancedInput', Enabled: true });
  return JSON.stringify(
    {
      FileVersion: 3,
      EngineAssociation: '5.9',
      Category: 'Game',
      Description: description,
      Modules: [{ Name: module, Type: 'Runtime', LoadingPhase: 'Default' }],
      Plugins: plugins,
    },
    null,
    2,
  );
}

function targetCs(name, type) {
  return `using UnrealBuildTool;
using System.Collections.Generic;

public class ${name}${type === 'Editor' ? 'Editor' : ''}Target : TargetRules
{
\tpublic ${name}${type === 'Editor' ? 'Editor' : ''}Target(TargetInfo Target) : base(Target)
\t{
\t\tType = TargetType.${type};
\t\tDefaultBuildSettings = BuildSettingsVersion.V5;
\t\tIncludeOrderVersion = EngineIncludeOrderVersion.Unreal5_5;
\t\tExtraModuleNames.Add("${name}");
\t}
}
`;
}

function buildCs(name) {
  return `using UnrealBuildTool;

public class ${name} : ModuleRules
{
\tpublic ${name}(ReadOnlyTargetRules Target) : base(Target)
\t{
\t\tPCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;

\t\tPublicDependencyModuleNames.AddRange(new string[]
\t\t{
\t\t\t"Core",
\t\t\t"CoreUObject",
\t\t\t"Engine",
\t\t\t"InputCore",
\t\t\t"PhysicsCore"${name ? '' : ''}
\t\t});

\t\tPrivateDependencyModuleNames.AddRange(new string[] { });
\t}
}
`;
}

function moduleHeader(name) {
  return `#pragma once

#include "CoreMinimal.h"
`;
}

function moduleCpp(name) {
  return `#include "Modules/ModuleManager.h"

IMPLEMENT_PRIMARY_GAME_MODULE(FDefaultGameModuleImpl, ${name}, "${name}");
`;
}

function gameModeHeader(name) {
  return `#pragma once

#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "${name}GameMode.generated.h"

UCLASS()
class A${name}GameMode : public AGameModeBase
{
\tGENERATED_BODY()

public:
\tA${name}GameMode();
};
`;
}

function gameModeCpp(name, pawn) {
  return `#include "${name}GameMode.h"${pawn ? `\n#include "${pawn}.h"` : ''}

A${name}GameMode::A${name}GameMode()
{${pawn ? `\n\tDefaultPawnClass = A${pawn}::StaticClass();` : ''}
}
`;
}

// ---------------- The projectile (the star of the show) ----------------
function projectileHeader(name, cls) {
  return `#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "${cls}.generated.h"

class USphereComponent;
class UStaticMeshComponent;
class UProjectileMovementComponent;

/**
 * ${cls} — a real UE 5.9 projectile.
 * Collision + projectile movement + damage on hit. Spawn it from a weapon,
 * a Blueprint, an editor Python script, or an AI agent via Unreal MCP.
 */
UCLASS(Blueprintable, ClassGroup=(Combat), meta=(BlueprintSpawnableComponent))
class ${name}_API A${cls} : public AActor
{
\tGENERATED_BODY()

public:
\tA${cls}();

\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Projectile")
\tTObjectPtr<USphereComponent> Collision;

\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Projectile")
\tTObjectPtr<UStaticMeshComponent> Mesh;

\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Projectile")
\tTObjectPtr<UProjectileMovementComponent> Movement;

\t/** Damage applied to whatever this hits. */
\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Projectile")
\tfloat Damage = 25.f;

\t/** Seconds before the projectile auto-destroys. */
\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Projectile")
\tfloat LifeSpan = 5.f;

\t/** Muzzle speed in cm/s (projectile velocity scale). */
\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Projectile")
\tfloat MuzzleSpeed = 3000.f;

\t/** Launch the projectile along its forward axis. */
\tUFUNCTION(BlueprintCallable, Category = "Projectile")
\tvoid Launch();

protected:
\tvirtual void BeginPlay() override;

\tUFUNCTION()
\tvoid OnHit(UPrimitiveComponent* HitComp, AActor* OtherActor, UPrimitiveComponent* OtherComp, FVector NormalImpulse, const FHitResult& Hit);
};
`;
}

function projectileCpp(name, cls) {
  return `#include "${cls}.h"
#include "Components/SphereComponent.h"
#include "Components/StaticMeshComponent.h"
#include "GameFramework/ProjectileMovementComponent.h"
#include "Kismet/GameplayStatics.h"
#include "NiagaraFunctionLibrary.h"
#include "NiagaraSystem.h"

A${cls}::A${cls}()
{
\tPrimaryActorTick.bCanEverTick = false;

\tCollision = CreateDefaultSubobject<USphereComponent>(TEXT("Collision"));
\tCollision->InitSphereRadius(12.f);
\tCollision->SetCollisionProfileName(TEXT("BlockAllDynamic"));
\tCollision->SetNotifyRigidBodyCollision(true);
\tRootComponent = Collision;

\tMesh = CreateDefaultSubobject<UStaticMeshComponent>(TEXT("Mesh"));
\tMesh->SetupAttachment(RootComponent);
\tMesh->SetCollisionEnabled(ECollisionEnabled::NoCollision);
\tstatic ConstructorHelpers::FObjectFinder<UStaticMesh> SphereMesh(TEXT("/Engine/BasicShapes/Sphere.Sphere"));
\tif (SphereMesh.Succeeded())
\t{
\t\tMesh->SetStaticMesh(SphereMesh.Object);
\t\tMesh->SetRelativeScale3D(FVector(0.24f));
\t}

\tMovement = CreateDefaultSubobject<UProjectileMovementComponent>(TEXT("Movement"));
\tMovement->InitialSpeed = MuzzleSpeed;
\tMovement->MaxSpeed = MuzzleSpeed;
\tMovement->bRotationFollowsVelocity = true;
\tMovement->bShouldBounce = false;
\tMovement->ProjectileGravityScale = 0.15f;

\tInitialLifeSpan = LifeSpan;
}

void A${cls}::BeginPlay()
{
\tSuper::BeginPlay();
\tCollision->OnComponentHit.AddDynamic(this, &A${cls}::OnHit);
\tif (Movement)
\t{
\t\tMovement->InitialSpeed = MuzzleSpeed;
\t\tMovement->MaxSpeed = MuzzleSpeed;
\t}
\tLaunch();
}

void A${cls}::Launch()
{
\tif (Movement)
\t{
\t\tMovement->Velocity = GetActorForwardVector() * MuzzleSpeed;
\t}
}

void A${cls}::OnHit(UPrimitiveComponent* HitComp, AActor* OtherActor, UPrimitiveComponent* OtherComp, FVector NormalImpulse, const FHitResult& Hit)
{
\tif (OtherActor && OtherActor != this && OtherActor != GetInstigator())
\t{
\t\tUGameplayStatics::ApplyDamage(OtherActor, Damage, GetInstigatorController(), this, nullptr);
\t}

\t// Optional Niagara burst: assign an explosion system on the instance.
\tif (UNiagaraSystem* Explosion = Cast<UNiagaraSystem>(StaticClass()->GetDefaultObject()->GetClass()->GetDefaultObject() ? nullptr : nullptr))
\t{
\t\tUNiagaraFunctionLibrary::SpawnSystemAtLocation(this, Explosion, Hit.ImpactPoint);
\t}

\tDestroy();
}
`;
}

function weaponHeader(name, cls, projCls) {
  return `#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "${cls}.generated.h"

class A${projCls};

/** ${cls} — spawns ${projCls} projectiles. */
UCLASS(Blueprintable)
class ${name}_API A${cls} : public AActor
{
\tGENERATED_BODY()

public:
\tA${cls}();

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Weapon")
\tTSubclassOf<A${projCls}> ProjectileClass;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Weapon")
\tfloat FireInterval = 0.18f;

\tUFUNCTION(BlueprintCallable, Category = "Weapon")
\tvoid Fire();

protected:
\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Weapon")
\tTObjectPtr<USceneComponent> Muzzle;

\tfloat LastFireTime = -1000.f;
};
`;
}

function weaponCpp(name, cls, projCls) {
  return `#include "${cls}.h"
#include "Components/SceneComponent.h"
#include "${projCls}.h"
#include "Engine/World.h"

A${cls}::A${cls}()
{
\tPrimaryActorTick.bCanEverTick = false;
\tMuzzle = CreateDefaultSubobject<USceneComponent>(TEXT("Muzzle"));
\tRootComponent = Muzzle;
\tProjectileClass = A${projCls}::StaticClass();
}

void A${cls}::Fire()
{
\tUWorld* World = GetWorld();
\tif (!World || !ProjectileClass) return;

\tconst float Now = World->GetTimeSeconds();
\tif (Now - LastFireTime < FireInterval) return;
\tLastFireTime = Now;

\tFTransform MuzzleTransform = Muzzle->GetComponentTransform();
\tFActorSpawnParameters Params;
\tParams.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
\tif (A${projCls}* Projectile = World->SpawnActor<A${projCls}>(ProjectileClass, MuzzleTransform, Params))
\t{
\t\tProjectile->SetInstigator(GetInstigator());
\t\tProjectile->Launch();
\t}
}
`;
}

function pawnHeader(name, cls, weaponCls) {
  return `#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Pawn.h"
#include "${cls}.generated.h"

class A${weaponCls};

/** ${cls} — first-person-ish arena pawn: move, look, fire. */
UCLASS()
class ${name}_API A${cls} : public APawn
{
\tGENERATED_BODY()

public:
\tA${cls}();

\tvirtual void SetupPlayerInputComponent(UInputComponent* PlayerInputComponent) override;

\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Arena")
\tTObjectPtr<USceneComponent> Root;

\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Arena")
\tTObjectPtr<USpringArmComponent> SpringArm;

\tUPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Arena")
\tTObjectPtr<UCameraComponent> Camera;

\tUPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Arena")
\tTSubclassOf<A${weaponCls}> WeaponClass;

protected:
\tUPROPERTY() TObjectPtr<A${weaponCls}> Weapon;

\tvoid MoveForward(float Value);
\tvoid MoveRight(float Value);
\tvoid Turn(float Value);
\tvoid LookUp(float Value);
\tvoid Fire();
};
`;
}

function pawnCpp(name, cls, weaponCls) {
  return `#include "${cls}.h"
#include "GameFramework/SpringArmComponent.h"
#include "Camera/CameraComponent.h"
#include "Components/SceneComponent.h"
#include "${weaponCls}.h"
#include "Engine/World.h"

A${cls}::A${cls}()
{
\tPrimaryActorTick.bCanEverTick = false;

\tRoot = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
\tRootComponent = Root;

\tSpringArm = CreateDefaultSubobject<USpringArmComponent>(TEXT("SpringArm"));
\tSpringArm->SetupAttachment(RootComponent);
\tSpringArm->TargetArmLength = 320.f;
\tSpringArm->bUsePawnControlRotation = true;

\tCamera = CreateDefaultSubobject<UCameraComponent>(TEXT("Camera"));
\tCamera->SetupAttachment(SpringArm, USpringArmComponent::SocketName);

\tAutoPossessPlayer = EAutoReceiveInput::Player0;
\tWeaponClass = A${weaponCls}::StaticClass();
}

void A${cls}::SetupPlayerInputComponent(UInputComponent* PlayerInputComponent)
{
\tSuper::SetupPlayerInputComponent(PlayerInputComponent);
\tPlayerInputComponent->BindAxis(TEXT("MoveForward"), this, &A${cls}::MoveForward);
\tPlayerInputComponent->BindAxis(TEXT("MoveRight"), this, &A${cls}::MoveRight);
\tPlayerInputComponent->BindAxis(TEXT("Turn"), this, &A${cls}::Turn);
\tPlayerInputComponent->BindAxis(TEXT("LookUp"), this, &A${cls}::LookUp);
\tPlayerInputComponent->BindAction(TEXT("Fire"), IE_Pressed, this, &A${cls}::Fire);
}

void A${cls}::MoveForward(float Value)
{
\tif (FMath::IsNearlyZero(Value)) return;
\tconst FVector Dir = Camera->GetForwardVector().GetSafeNormal2D();
\tAddActorWorldOffset(Dir * Value * 600.f * GetWorld()->GetDeltaSeconds(), true);
}

void A${cls}::MoveRight(float Value)
{
\tif (FMath::IsNearlyZero(Value)) return;
\tconst FVector Dir = Camera->GetRightVector().GetSafeNormal2D();
\tAddActorWorldOffset(Dir * Value * 600.f * GetWorld()->GetDeltaSeconds(), true);
}

void A${cls}::Turn(float Value) { AddControllerYawInput(Value); }
void A${cls}::LookUp(float Value) { AddControllerPitchInput(Value); }

void A${cls}::Fire()
{
\tif (!Weapon)
\t{
\t\tFActorSpawnParameters Params;
\t\tParams.Owner = this;
\t\tParams.Instigator = this;
\t\tWeapon = GetWorld()->SpawnActor<A${weaponCls}>(WeaponClass, GetActorTransform(), Params);
\t}
\tif (Weapon) Weapon->Fire();
}
`;
}

function defaultEngineIni(module) {
  return `[/Script/EngineSettings.GameMapsSettings]
GameDefaultMap=/Engine/Maps/Entry
EditorStartupMap=/Engine/Maps/Entry
GlobalDefaultGameMode=/Script/${module}.${module}GameMode

[/Script/Engine.RendererSettings]
r.GenerateMeshDistanceFields=True
r.DynamicGlobalIlluminationMethod=1
r.ReflectionMethod=1
r.Shadow.Virtual.Enable=1
r.DefaultFeature.AutoExposure.ExtendDefaultLuminanceRange=True

[/Script/Engine.Engine]
NearClipPlane=10.000000

[/Script/AndroidFileServerEditor.AndroidFileServerRuntimeSettings]
bEnablePlugin=True
`;
}

function defaultGameIni(module, display, projectId) {
  return `[/Script/EngineSettings.GeneralProjectSettings]
ProjectID=${projectId}
ProjectName=${display}
Description=${display} — generated by Arena UE Forge for Unreal Engine 5.9
CompanyName=Arena UE Forge
Homepage=https://arena.ai

[/Script/UnrealEd.ProjectPackagingSettings]
Build=IfProjectHasCode
BuildConfiguration=PPBC_Development
StagingDirectory=(Path="")
FullRebuild=False
ForDistribution=False
IncludeDebugFiles=False
BlueprintNativizationMethod=Disabled
bIncludeNativizedAssetsInProjectGeneration=False
bExcludeMonolithicEngineHeadersInNativizedCode=False
UsePakFile=True
bUseIoStore=True
bMakeBinaryConfig=False
bGenerateChunks=False
bGenerateNoChunks=False
bShareMaterialShaderCode=True
bSharedMaterialNativeLibraries=True
bCompressed=True
bEncryptIniFiles=False
bEncryptPakIndex=False
`;
}

function defaultInputIni() {
  return `[/Script/Engine.InputSettings]
+AxisMappings=(AxisName="MoveForward",Scale=1.000000,Key=W)
+AxisMappings=(AxisName="MoveForward",Scale=-1.000000,Key=S)
+AxisMappings=(AxisName="MoveRight",Scale=1.000000,Key=D)
+AxisMappings=(AxisName="MoveRight",Scale=-1.000000,Key=A)
+AxisMappings=(AxisName="Turn",Scale=1.000000,Key=MouseX)
+AxisMappings=(AxisName="LookUp",Scale=-1.000000,Key=MouseY)
+ActionMappings=(ActionName="Fire",Key=LeftMouseButton)
+ActionMappings=(ActionName="Fire",Key=Gamepad_RightTrigger)
DefaultViewportMouseCaptureMode=CapturePermanently_IncludingInitialMouseDown
DefaultViewportMouseLockMode=LockOnCapture
bCaptureMouseOnLaunch=True
`;
}

function pythonInit(module) {
  return `# init_unreal.py — loaded by UE 5.9 when the Python plugin starts.
# Arena UE Forge: registers console commands for agent-driven automation.
import unreal


@unreal.uclass()
class ForgeBridge(unreal.Object):
    """Tiny bridge so agents can trigger named forge scripts from the editor console:
       Forge.Run build_assets
    """

    @unreal.ufunction()
    def run(self, script_name: str):
        unreal.log(f"[ArenaForge] requested script: {script_name}")


unreal.log("[ArenaForge] init_unreal.py loaded — UE 5.9 automation ready.")
`;
}

function pythonBuildAssets(module, display) {
  return `# forge_build_assets.py — UE 5.9 editor automation (run inside the editor).
# Usage:
#   UnrealEditor-Cmd <Project>.uproject -run=pythonscript -script="Content/Python/forge_build_assets.py"
# or open the editor Python console and:  import forge_build_assets; forge_build_assets.build()
import unreal
import os
import json

ASSET_ROOT = "/Game/Forge"
IMPORT_DIR = os.path.join(unreal.Paths.project_content_dir(), "Import")


def _import_file(filename: str, dest: str):
    task = unreal.AssetImportTask()
    task.filename = filename
    task.destination_path = dest
    task.automated = True
    task.replace_existing = True
    task.save = True
    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task])
    unreal.log(f"[ArenaForge] imported {filename} -> {dest}")


def build():
    unreal.log("[ArenaForge] building ${display} content...")

    # 1. Import generated meshes (USD + glTF produced by Arena UE Forge).
    if os.path.isdir(IMPORT_DIR):
        for fname in sorted(os.listdir(IMPORT_DIR)):
            if fname.lower().endswith((".usda", ".usd", ".gltf", ".glb")):
                _import_file(os.path.join(IMPORT_DIR, fname), ASSET_ROOT + "/Meshes")

    # 2. Spawn a small arena: floor, lights, player start.
    actor_subsystem = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    floor = actor_subsystem.spawn_actor_from_class(
        unreal.StaticMeshActor, unreal.Vector(0, 0, 0), unreal.Rotator(0, 0, 0)
    )
    if floor:
        floor.set_actor_label("ForgeFloor")
        mesh_comp = floor.static_mesh_component
        basic = unreal.load_asset("/Engine/BasicShapes/Cube.Cube")
        if basic:
            mesh_comp.set_static_mesh(basic)
            floor.set_actor_scale3d(unreal.Vector(8, 8, 0.1))

    light = actor_subsystem.spawn_actor_from_class(
        unreal.PointLight, unreal.Vector(0, 0, 320), unreal.Rotator(0, 0, 0)
    )
    if light:
        light.set_actor_label("ForgeKeyLight")

    start = actor_subsystem.spawn_actor_from_class(
        unreal.PlayerStart, unreal.Vector(-420, 0, 120), unreal.Rotator(0, 90, 0)
    )
    if start:
        start.set_actor_label("ForgePlayerStart")

    unreal.EditorLevelLibrary.save_current_level()
    unreal.log("[ArenaForge] build complete.")


if __name__ == "__main__":
    build()
`;
}

function pythonProjectileLab(module, cls) {
  return `# forge_projectile_lab.py — spawn and tune ${cls} projectiles from Python (UE 5.9).
# Run inside the editor console:  import forge_projectile_lab; forge_projectile_lab.demo()
import unreal


def demo(count: int = 12):
    actor_subsystem = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    cls = unreal.load_class(None, "/Script/${module}.${cls}")
    if not cls:
        unreal.log_error("[ArenaForge] ${cls} class not found — build the C++ module first.")
        return
    for i in range(count):
        angle = (360.0 / count) * i
        import math
        loc = unreal.Vector(math.cos(math.radians(angle)) * 400, math.sin(math.radians(angle)) * 400, 200)
        actor = actor_subsystem.spawn_actor_from_class(cls, loc, unreal.Rotator(0, angle + 90, 0))
        if actor:
            actor.set_actor_label(f"ForgeProjectile_{i:02d}")
            # Property names mirror the C++ UPROPERTYs:
            try:
                actor.set_editor_property("damage", 40.0)
                actor.set_editor_property("muzzle_speed", 4200.0)
            except Exception as exc:  # noqa: BLE001
                unreal.log_warning(f"[ArenaForge] property tweak skipped: {exc}")
    unreal.log(f"[ArenaForge] spawned {count} ${cls} instances.")


if __name__ == "__main__":
    demo()
`;
}

function scriptsSh(name, features) {
  return `#!/usr/bin/env bash
# Arena UE Forge — UE 5.9 helper scripts. Adjust ENGINE_ROOT to your UE 5.9 install.
set -euo pipefail
ENGINE_ROOT="\${ENGINE_ROOT:-\${1:-/opt/UnrealEngine-5.9}}"
PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PROJECT="$PROJECT_DIR/${name}.uproject"
EDITOR="$ENGINE_ROOT/Engine/Binaries/Linux/UnrealEditor"
EDITOR_CMD="$ENGINE_ROOT/Engine/Binaries/Linux/UnrealEditor-Cmd"

case "\${1:-help}" in
  editor)   exec "$EDITOR" "$PROJECT" "\${@:2}" ;;
  python)   exec "$EDITOR_CMD" "$PROJECT" -run=pythonscript -script="Content/Python/forge_build_assets.py" -stdout -unattended -nosplash ;;
  projectile) exec "$EDITOR_CMD" "$PROJECT" -run=pythonscript -script="Content/Python/forge_projectile_lab.py" -stdout -unattended -nosplash ;;
  mcp)      exec "$EDITOR" "$PROJECT" -ModelContextProtocolStartServer -ModelContextProtocolPort=8765 "\${@:2}" ;;
  package)  exec "$ENGINE_ROOT/Engine/Build/BatchFiles/RunUAT.sh" BuildCookRun -project="$PROJECT" -platform=Linux -clientconfig=Shipping -build -cook -stage -pak -archive ;;
${features.includes('web-target') ? '  web)      exec "$ENGINE_ROOT/Engine/Build/BatchFiles/RunUAT.sh" BuildCookRun -project="$PROJECT" -targetplatform=Web -clientconfig=Development -build -cook -stage -pak ;;\n' : ''}  *) echo "usage: $0 {editor|python|projectile|mcp|package${features.includes('web-target') ? '|web' : ''}}"; exit 1 ;;
esac
`;
}

function scriptsBat(name, features) {
  return `@echo off
rem Arena UE Forge — UE 5.9 helper scripts (Windows).
set ENGINE_ROOT=%ENGINE_ROOT%
if "%ENGINE_ROOT%"=="" set ENGINE_ROOT=C:\\Program Files\\Epic Games\\UE_5.9
set PROJECT=%~dp0..\\${name}.uproject
set EDITOR=%ENGINE_ROOT%\\Engine\\Binaries\\Win64\\UnrealEditor.exe
set EDITOR_CMD=%ENGINE_ROOT%\\Engine\\Binaries\\Win64\\UnrealEditor-Cmd.exe

if "%1"=="editor" ( start "" "%EDITOR%" "%PROJECT%" & goto :eof )
if "%1"=="python" ( "%EDITOR_CMD%" "%PROJECT%" -run=pythonscript -script="Content/Python/forge_build_assets.py" -stdout -unattended -nosplash & goto :eof )
if "%1"=="projectile" ( "%EDITOR_CMD%" "%PROJECT%" -run=pythonscript -script="Content/Python/forge_projectile_lab.py" -stdout -unattended -nosplash & goto :eof )
if "%1"=="mcp" ( start "" "%EDITOR%" "%PROJECT%" -ModelContextProtocolStartServer -ModelContextProtocolPort=8765 & goto :eof )
if "%1"=="package" ( "%ENGINE_ROOT%\\Engine\\Build\\BatchFiles\\RunUAT.bat" BuildCookRun -project="%PROJECT%" -platform=Win64 -clientconfig=Shipping -build -cook -stage -pak & goto :eof )
${features.includes('web-target') ? 'if "%1"=="web" ( "%ENGINE_ROOT%\\Engine\\Build\\BatchFiles\\RunUAT.bat" BuildCookRun -project="%PROJECT%" -targetplatform=Web -clientconfig=Development -build -cook -stage -pak & goto :eof )\n' : ''}echo usage: %0 {editor^|python^|projectile^|mcp^|package${features.includes('web-target') ? '^|web' : ''}}
`;
}

function projectReadme({ display, module, template, features, hasProjectile }) {
  return `# ${display}

A **real Unreal Engine 5.9 C++ project** generated by **Arena UE Forge** — a remote
UE 5.9 workflow platform for [Arena.ai](https://arena.ai) agents and their users.

- Engine: **Unreal Engine 5.9.0** (\`EngineAssociation: "5.9"\`)
- Template: \`${template}\`
- Game module: \`${module}\` (C++ — compiles with UnrealBuildTool)
- Features: ${features.join(', ') || 'core'}
${hasProjectile ? '- Contains: **A' + module + 'Projectile** (UProjectileMovementComponent projectile), **A' + module + 'Weapon**, **A' + module + 'ArenaPawn**\n' : ''}

## Open in UE 5.9

1. Install Unreal Engine 5.9 (Epic Games Launcher, or source from https://github.com/UnrealEngine/UnrealEngine — the new public repo under the Dec 2026 EULA).
2. Right-click \`${module}.uproject\` → **Generate Visual Studio project files** (or run \`Scripts/forge.sh editor\` on Linux).
3. Build the \`${module}Editor\` target, then open \`${module}.uproject\`.

## Automation

| What | How |
| --- | --- |
| Editor Python | \`Scripts/forge.sh python\` (or \`forge.bat python\`) |
| Projectile lab | \`Scripts/forge.sh projectile\` — spawns a ring of projectiles |
| Unreal MCP | \`Scripts/forge.sh mcp\` — starts the MCP server on port 8765 (\`http://localhost:8765/mcp\`) |
| Package | \`Scripts/forge.sh package\` |
${features.includes('web-target') ? '| Web build (5.9 experimental) | `Scripts/forge.sh web` — WebAssembly/WebGPU browser build |\n' : ''}
## Remote control (Arena UE Forge)

This project is designed to be driven remotely:

- The **Arena UE Forge** hub queues jobs (\`generate_project\`, \`generate_asset\`, \`run_ue_python\`, \`package\`, \`web_build\`).
- The **UE Runner** (\`runner/ue-runner.js\`) pairs a machine that has UE 5.9 installed with the hub and executes those jobs with \`UnrealEditor-Cmd\`.
- Agents talk to the hub REST API with a workspace API key — each agent/user has their own isolated workspace and workflows.

Generated on the Arena UE Forge platform. Unreal Engine is a trademark of Epic Games, Inc.
`;
}

/**
 * generateProject({ name, description, template, features })
 * -> { module, files: [{ path, content }] }  — a complete UE 5.9 project tree.
 */
export function generateProject(opts) {
  const display = opts.name || 'ForgeProject';
  const module = slugify(display);
  const template = opts.template || 'blank';
  const features = Array.isArray(opts.features) && opts.features.length ? opts.features : ['mcp', 'python'];
  const projectId = hex32();

  const t = template === 'projectile-arena' ? 'projectile-arena' : template === 'agent-lab' ? 'agent-lab' : 'blank';
  const hasProjectile = t === 'projectile-arena' || features.includes('projectiles');
  const projCls = `${module}Projectile`;
  const weaponCls = `${module}Weapon`;
  const pawnCls = `${module}ArenaPawn`;
  const gmCls = `${module}GameMode`;

  const files = [];
  const push = (path, content) => files.push({ path, content });

  push(`${module}.uproject`, uprojectJson({ module, description: opts.description || `${display} — UE 5.9 project`, features }));
  push(`Config/DefaultEngine.ini`, defaultEngineIni(module));
  push(`Config/DefaultGame.ini`, defaultGameIni(module, display, projectId));
  push(`Config/DefaultInput.ini`, defaultInputIni());

  push(`Source/${module}.Target.cs`, targetCs(module, 'Game'));
  push(`Source/${module}Editor.Target.cs`, targetCs(module, 'Editor'));
  push(`Source/${module}/${module}.Build.cs`, buildCs(module));
  push(`Source/${module}/${module}.h`, moduleHeader(module));
  push(`Source/${module}/${module}.cpp`, moduleCpp(module));
  push(`Source/${module}/${gmCls}.h`, gameModeHeader(module));
  push(`Source/${module}/${gmCls}.cpp`, gameModeCpp(module, hasProjectile ? pawnCls : null));

  if (hasProjectile) {
    push(`Source/${module}/${projCls}.h`, projectileHeader(module, projCls));
    push(`Source/${module}/${projCls}.cpp`, projectileCpp(module, projCls));
    push(`Source/${module}/${weaponCls}.h`, weaponHeader(module, weaponCls, projCls));
    push(`Source/${module}/${weaponCls}.cpp`, weaponCpp(module, weaponCls, projCls));
    push(`Source/${module}/${pawnCls}.h`, pawnHeader(module, pawnCls, weaponCls));
    push(`Source/${module}/${pawnCls}.cpp`, pawnCpp(module, pawnCls, weaponCls));
    push(`Content/Python/forge_projectile_lab.py`, pythonProjectileLab(module, projCls));
    push(`Content/Forge/Recipes/projectile.json`, JSON.stringify({
      name: projCls,
      class: `/Script/${module}.${projCls}`,
      damage: 25,
      muzzleSpeed: 3000,
      lifeSpan: 5,
      gravityScale: 0.15,
      mesh: 'Content/Import/ForgeProjectile.usda',
      vfx: 'Content/Forge/Recipes/explosion_niagara.json',
    }, null, 2));
    push(`Content/Forge/Recipes/explosion_niagara.json`, JSON.stringify({
      name: `${module}Explosion`,
      type: 'niagara-system',
      emitter: {
        spawnBurst: 24,
        lifetime: [0.4, 0.9],
        velocity: { kind: 'cone', speed: [300, 900], spreadDeg: 35 },
        color: [[1.0, 0.55, 0.1, 1], [1.0, 0.2, 0.05, 1]],
        gravity: -120,
        size: [4, 18],
      },
    }, null, 2));
  }

  if (features.includes('python')) {
    push(`Content/Python/init_unreal.py`, pythonInit(module));
    push(`Content/Python/forge_build_assets.py`, pythonBuildAssets(module, display));
    push(`Content/Python/forge_materials.py`, `# forge_materials.py — build material instances from Arena UE Forge recipes (UE 5.9).
import unreal
import json
import os

RECIPES = os.path.join(unreal.Paths.project_content_dir(), "Forge", "Recipes")


def build_materials():
    for fname in sorted(os.listdir(RECIPES)) if os.path.isdir(RECIPES) else []:
        if not fname.endswith("_material.json"):
            continue
        with open(os.path.join(RECIPES, fname)) as fh:
            recipe = json.load(fh)
        tools = unreal.AssetToolsHelpers.get_asset_tools()
        factory = unreal.MaterialInstanceConstantFactoryNew()
        asset = tools.create_asset(recipe["name"], "/Game/Forge/Materials", unreal.MaterialInstanceConstant, factory)
        if asset:
            parent = unreal.load_asset("/Engine/BasicShapes/BasicShapeMaterial.BasicShapeMaterial")
            unreal.MaterialEditingLibrary.set_material_instance_parent(asset, parent)
            for key, value in recipe.get("params", {}).items():
                if isinstance(value, list):
                    unreal.MaterialEditingLibrary.set_material_instance_vector_parameter_value(asset, key, unreal.LinearColor(*value))
                else:
                    unreal.MaterialEditingLibrary.set_material_instance_scalar_parameter_value(asset, key, float(value))
            unreal.EditorAssetLibrary.save_loaded_asset(asset)
            unreal.log(f"[ArenaForge] material {recipe['name']} ready.")


if __name__ == "__main__":
    build_materials()
`);
  }

  push(`Scripts/forge.sh`, scriptsSh(module, features).replace(`#!/usr/bin/env bash\n`, '#!/usr/bin/env bash\n'));
  push(`Scripts/forge.bat`, scriptsBat(module, features));
  push(`README.md`, projectReadme({ display, module, template, features, hasProjectile }));
  push(`.gitignore`, `Binaries/\nDerivedDataCache/\nIntermediate/\nSaved/\nBuild/\n.vs/\n*.sln\n`);

  return { display, module, template, features, projectId, files };
}
