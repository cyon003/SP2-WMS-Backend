import "dotenv/config";
import { prisma } from "../dist/lib/prisma.js";
import { orderGrants, fulfillmentGrants, adjustmentGrants } from "../dist/auth/catalog.js";
import { normalizeRole } from "../dist/auth/roles.js";
import { securityLock } from "../dist/auth/service.js";

try {
  const flags = process.argv.slice(2);
  if (flags.some(arg=>!["--apply","--fulfillment","--adjustments"].includes(arg)) ||
      flags.filter(arg=>arg!=="--apply").length > 1)
    throw Error("Unknown permission synchronization option");
  await prisma.$transaction(async tx=>{
    await securityLock(tx);
    const roles=await tx.role.findMany();
    const grants = flags.includes("--adjustments") ? adjustmentGrants :
      flags.includes("--fulfillment") ? fulfillmentGrants : orderGrants;
    for(const [role,permissions] of Object.entries(grants)){
      const matches=roles.filter(r=>normalizeRole(r.roleName)===role);
      if(matches.length!==1) throw Error("Expected one role for "+role);
      const roleId=matches[0].id;
      console.log(role,permissions.join(", "));
      if(!process.argv.includes("--apply")) continue;
      for(const permissionName of permissions){
        const permission=await tx.permission.upsert({where:{permissionName},create:{permissionName},update:{}});
        await tx.rolePermission.createMany({data:[{roleId,permissionId:permission.id}],skipDuplicates:true});
      }
    }
  });
} finally { await prisma.$disconnect(); }
