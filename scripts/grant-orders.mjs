import "dotenv/config";
import { prisma } from "../dist/lib/prisma.js";
import { orderGrants, fulfillmentGrants } from "../dist/auth/catalog.js";
import { normalizeRole } from "../dist/auth/roles.js";
import { securityLock } from "../dist/auth/service.js";

try {
  if (process.argv.slice(2).some(arg=>!["--apply","--fulfillment"].includes(arg)))
    throw Error("Unknown permission synchronization option");
  await prisma.$transaction(async tx=>{
    await securityLock(tx);
    const roles=await tx.role.findMany();
    for(const [role,permissions] of Object.entries(process.argv.includes("--fulfillment") ? fulfillmentGrants : orderGrants)){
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
