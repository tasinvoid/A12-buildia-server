const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");
const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
dotenv.config();
const admin = require("firebase-admin");
const nodemailer = require("nodemailer");


const stripe = require("stripe")(process.env.STRIPE_SECRET_KEY);
const app = express();
const port = process.env.PORT || 3000;
// const decoded = Buffer.from(process.env.FB_SERVICE_KEY, 'base64').toString('utf8')
// const serviceAccount = JSON.parse(decoded);
const serviceAccount = require("./fb-service-key.json");

app.use(cors());
app.use(express.json());

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});
const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.MAIL_USER,
    pass: process.env.GOOGLE_APP_PASSWORD,
  },
});
const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.mlu0v9d.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;
// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});
async function run() {
  try {
    await client.connect();
    const db = client.db("buildia");
    const apartmentsCollection = db.collection("allApartments");
    const usersCollection = db.collection("users");
    const paymentsCollection = db.collection("payments");
    const couponsCollection = db.collection("cupons");
    const announcementsCollection = db.collection("announcements");

    const verifyFBToken = async (req, res, next) => {
      const tokenWithBearer = req.headers.authorization;
      if (!tokenWithBearer) {
        return res.status(401).send({ message: "Unauthorized access" });
      }
      const token = tokenWithBearer.split(" ")[1];
      if (!token) {
        return res.status(401).send({ message: "Unauthorized access" });
      }
      //verify token
      try {
        const decoded = await admin.auth().verifyIdToken(token);
        req.decoded = decoded;
        next();
      } catch (err) {
        return res.status(403).send({ message: "forbidden access" });
      }
    };
    const verifyAdmin = async (req, res, next) => {
      if (!req.decoded || !req.decoded.email) {
        return res
          .status(403)
          .send({ message: "Forbidden: Authentication required." });
      }
      const adminEmail = req.decoded.email;

      try {
        const userFromDB = await usersCollection.findOne({ email: adminEmail });
        if (userFromDB && userFromDB.role === "admin") {
          next();
        } else {
          return res
            .status(403)
            .send({ message: "Forbidden: Requires administrator access." });
        }
      } catch (error) {
        console.error("Error verifying admin role:", error);
        res
          .status(500)
          .send({ message: "Server error during role verification." });
      }
    };
    const verifyMember = async (req, res, next) => {
      if (!req.decoded || !req.decoded.email) {
        return res
          .status(403)
          .send({ message: "Forbidden: Authentication required." });
      }
      const userEmail = req.decoded.email;

      try {
        const userFromDB = await usersCollection.findOne({ email: userEmail });
        if (
          userFromDB &&
          (userFromDB.role === "member" || userFromDB.role === "admin")
        ) {
          next();
        } else {
          return res
            .status(403)
            .send({ message: "Forbidden: Requires member access." });
        }
      } catch (error) {
        console.error("Error verifying member role:", error);
        res
          .status(500)
          .send({ message: "Server error during role verification." });
      }
    };
    app.post("/send-email", async (req, res) => {
      const { from, subject, text } = req.body;

      const mailOptions = {
        from, // Sender address
        to : process.env.MAIL_USER, // Recipient email from the request body
        subject, // Subject line
        text, // Plain text body
        
      };

      try {
        await transporter.sendMail(mailOptions);
        console.log("Email sent successfully!");
        res.status(200).json({ message: "Email sent successfully!" });
      } catch (error) {
        console.error("Error sending email:", error);
        res.status(500).json({ message: "Error sending email." });
      }
    });
    app.post("/newCoupons", verifyFBToken, verifyAdmin, async (req, res) => {
      // Expecting couponCode, discountValue, validUntil, description, minimumPurchase
      const {
        couponCode,
        discountValue,
        validUntil,
        description,
        minimumPurchase,
      } = req.body;

      // Basic validation
      if (!couponCode || !discountValue || !validUntil) {
        return res.status(400).send({
          message: "Please provide couponCode, discountValue, and validUntil.",
        });
      }
      try {
        // Optional: Check if a coupon with this code already exists to prevent duplicates
        const existingCoupon = await couponsCollection.findOne({
          couponCode: couponCode.toUpperCase(),
        });
        if (existingCoupon) {
          return res
            .status(409)
            .send({ message: "Coupon with this code already exists." });
        }

        const newCoupon = {
          couponCode: couponCode.toUpperCase(), // Store code in uppercase for consistency
          discountValue: parseFloat(discountValue), // Ensure it's stored as a number
          validUntil: new Date(validUntil), // Convert the date string to a BSON Date object
          isActive: true, // New coupons are active by default
          description: description || "", // Use empty string if description is not provided
          minimumPurchase: minimumPurchase ? parseFloat(minimumPurchase) : 0, // Store as number, default to 0
          createdAt: new Date(), // Optional: Add creation timestamp
        };

        const result = await couponsCollection.insertOne(newCoupon);
        res.status(201).send({
          message: "Coupon created successfully!",
          insertedId: result.insertedId,
          coupon: newCoupon, // Send back the newly created coupon object
        });
      } catch (error) {
        console.error("Error creating coupon:", error);
        res.status(500).send({ message: "Server Error", error: error.message });
      }
    });
    app.patch(
      "/coupons/:id/availability",
      verifyFBToken,
      verifyAdmin,
      async (req, res) => {
        const { id } = req.params;
        const { isActive } = req.body; // Expecting { isAvailable: true/false }

        // Validate input
        if (typeof isActive !== "boolean") {
          return res
            .status(400)
            .send({ message: "isAvailable must be a boolean value." });
        }

        try {
          const result = await couponsCollection.updateOne(
            { _id: new ObjectId(id) }, // Use ObjectId for _id
            { $set: { isActive: isActive } } // Update your 'isActive' field
          );

          if (result.modifiedCount === 0 && result.matchedCount === 0) {
            // If matchedCount is 0, coupon not found. If modifiedCount is 0, status was already the same.
            const coupon = await couponsCollection.findOne({
              _id: new ObjectId(id),
            });
            if (!coupon) {
              return res.status(404).send({ message: "Coupon not found." });
            }
            // If found but not modified, it means the 'isActive' status was already as requested.
            return res.status(200).send({
              message: `Coupon "${coupon.couponCode}" availability is already ${
                isAvailable ? "active" : "inactive"
              }.`,
              code: coupon.couponCode,
              isAvailable: coupon.isActive, // Send back the current status
            });
          }

          // Successfully updated
          const updatedCoupon = await couponsCollection.findOne({
            _id: new ObjectId(id),
          });
          res.status(200).send({
            message: "Coupon availability updated successfully.",
            coupon: updatedCoupon,
            code: updatedCoupon.couponCode, // Send code back for frontend Swal message
            isAvailable: updatedCoupon.isActive, // Send the updated status
          });
        } catch (error) {
          console.error(`Error updating coupon ${id} availability:`, error);
          res
            .status(500)
            .send({ message: "Server Error", error: error.message });
        }
      }
    );
    app.post("/coupons", verifyFBToken, verifyAdmin, async (req, res) => {
      const {
        code,
        discountPercentage,
        expiryDate,
        description,
        minimumPurchase,
      } = req.body;

      if (!code || !discountPercentage || !expiryDate) {
        return res.status(400).send({
          message: "Please provide code, discountPercentage, and expiryDate.",
        });
      }

      try {
        const existingCoupon = await couponsCollection.findOne({
          couponCode: code.toUpperCase(),
        });
        if (existingCoupon) {
          return res
            .status(409)
            .send({ message: "Coupon with this code already exists." });
        }

        const newCoupon = {
          couponCode: code.toUpperCase(), // Store as couponCode
          discountValue: discountPercentage, // Store as discountValue
          validUntil: new Date(expiryDate), // Store as validUntil
          isActive: true, // New coupons are active by default
          description: description || "",
          minimumPurchase: minimumPurchase || 0,
          createdAt: new Date(),
        };

        const result = await couponsCollection.insertOne(newCoupon);
        res.status(201).send({
          message: "Coupon created successfully!",
          insertedId: result.insertedId,
          coupon: newCoupon,
        });
      } catch (error) {
        console.error("Error creating coupon:", error);
        res.status(500).send({ message: "Server Error", error: error.message });
      }
    });

    //Admin -- make new announcement
    app.post("/announcements", verifyFBToken, verifyAdmin, async (req, res) => {
      const { title, description, senderEmail, senderName, timestamp } =
        req.body;
      if (!title || !description || !senderEmail || !timestamp) {
        return res
          .status(400)
          .send({ message: "Missing required announcement fields." });
      }
      if (req.decoded.email !== senderEmail) {
        return res.status(403).send({
          message: "Forbidden: You cannot post announcements as another user.",
        });
      }

      try {
        const newAnnouncement = {
          title,
          description,
          senderEmail,
          senderName,
          timestamp: new Date(timestamp),
          createdAt: new Date(),
        };

        const result = await announcementsCollection.insertOne(newAnnouncement);
        res.status(201).send(result);
      } catch (error) {
        console.error("Error adding new announcement:", error);
        res.status(500).send({ message: "Server error adding announcement." });
      }
    });
    //All -- find user role
    app.get("/users/role/:email", async (req, res) => {
      const email = req.params.email;

      try {
        const user = await usersCollection.findOne({ email: email });
        if (user) {
          res.status(200).send({ role: user.role || "user" });
        } else {
          res.status(404).send({ message: "User not found in database." });
        }
      } catch (error) {
        console.error("Error fetching user role:", error);
        res.status(500).send({ message: "Server error fetching user role." });
      }
    });
    //all --get all the announcement
    app.get("/announcements", verifyFBToken, async (req, res) => {
      try {
        const allAnnouncements = await announcementsCollection
          .find({})
          .sort({ timestamp: -1 })
          .toArray();
        res.status(200).send(allAnnouncements);
      } catch (error) {
        console.error("Error fetching announcements:", error);
        res
          .status(500)
          .send({ message: "Server error fetching announcements." });
      }
    });

    //stripe payment intent
    app.post("/create-payment-intent", async (req, res) => {
      const { amount, apartmentId } = req.body;

      // Basic validation
      if (isNaN(amount) || amount <= 0) {
        return res.status(400).send({ message: "Invalid amount provided." });
      }

      try {
        const paymentIntent = await stripe.paymentIntents.create({
          amount: amount,
          currency: "usd",
          payment_method_types: ["card"],
        });

        res.status(200).send({
          clientSecret: paymentIntent.client_secret,
        });
      } catch (error) {
        console.error("Error creating payment intent:", error);
        res.status(500).send({
          message: "Failed to create payment intent.",
          error: error.message,
        });
      }
    });
    //Admin -- update role
    app.patch(
      "/users/update-role/:email",

      verifyFBToken,
      verifyAdmin,

      async (req, res) => {
        const userEmailToUpdate = req.params.email;
        const { role: newRole } = req.body;

        if (!newRole || !["user", "member", "admin"].includes(newRole)) {
          return res.send({ message: "Invalid new role provided." });
        }

        const filter = { email: userEmailToUpdate };
        const updateDoc = {
          $set: { role: newRole },
        };

        const result = await usersCollection.updateOne(filter, updateDoc);

        if (result.modifiedCount === 0 && result.matchedCount === 0) {
          return res.status(404).send({
            message: "User not found or role already set to new role.",
          });
        }

        res
          .status(200)
          .send({ message: "User role updated successfully.", result });
      }
    );
    //admin-- role filter
    app.get("/usersFilter", verifyFBToken, verifyAdmin, async (req, res) => {
      try {
        const roleFilter = req.query.role;
        let query = {};
        if (roleFilter) {
          query.role = roleFilter;
        }

        const allUsers = await usersCollection.find(query).toArray();
        res.status(200).send(allUsers);
      } catch (error) {
        console.error("Error fetching users:", error);
        res.status(500).send({ message: "Server error fetching users." });
      }
    });
    //admin --dashboard info
    app.get(
      "/admin/dashboard-stats",
      verifyFBToken,
      verifyAdmin,
      async (req, res) => {
        try {
          const totalRooms = await apartmentsCollection.countDocuments({});
          const availableRooms = await apartmentsCollection.countDocuments({
            currentTenantEmail: { $exists: false },
          });
          const unavailableRooms = await paymentsCollection.countDocuments({
            paymentStatus: "pending",
          });

          const totalUsers = await usersCollection.countDocuments({});
          const totalMembers = await usersCollection.countDocuments({
            role: "member",
          });

          res.status(200).send({
            adminName: req.user ? req.user.displayName : "Admin",
            adminEmail: req.user ? req.user.email : "admin@example.com",
            adminImage: req.user
              ? req.user.photoURL
              : "https://i.ibb.co/VMyxS3j/user.png",
            totalRooms,
            availableRooms,
            unavailableRooms,
            totalUsers,
            totalMembers,
          });
        } catch (error) {
          console.error("Error fetching admin dashboard stats:", error);
          res
            .status(500)
            .send({ message: "Server error fetching dashboard data." });
        }
      }
    );

    app.get("/payments", verifyFBToken, verifyMember, async (req, res) => {
      try {
        const userEmail = req.query.email;

        if (!userEmail) {
          return res.status(400).send({ message: "User email is required." });
        }

        const userPayments = await paymentsCollection
          .find({ userEmail: userEmail })
          .toArray();

        res.status(200).send(userPayments);
      } catch (error) {
        console.error("Error fetching payments:", error);
        res.status(500).send({ message: "Server error fetching payments." });
      }
    });

    //get all coupons data
    app.get("/coupons", async (req, res) => {
      try {
        const allCoupons = await couponsCollection.find({}).toArray();
        res.status(200).send(allCoupons);
      } catch (error) {
        console.error("Error fetching coupons:", error);
        res.status(500).send({ message: "Server error fetching coupons." });
      }
    });
    //verify coupons
    app.post(
      "/validate-coupon",
      verifyFBToken,
      verifyMember,
      async (req, res) => {
        const { code, amount } = req.body;
        const today = new Date();

        try {
          // Find the coupon by code (case-insensitive) in the database
          const foundCoupon = await couponsCollection.findOne({
            couponCode: { $regex: new RegExp(`^${code}$`, "i") },
          });

          if (!foundCoupon) {
            return res
              .status(400)
              .send({ success: false, message: "Invalid coupon code." });
          }

          // Check if coupon is active
          if (!foundCoupon.isActive) {
            return res
              .status(400)
              .send({ success: false, message: "This coupon is not active." });
          }

          // Check coupon expiry date
          const validUntilDate = new Date(foundCoupon.validUntil);
          if (validUntilDate < today) {
            return res
              .status(400)
              .send({ success: false, message: "This coupon has expired." });
          }

          // Calculate discount amount
          const discountAmount = (amount * foundCoupon.discountValue) / 100;
          const newAmount = amount - discountAmount;

          res.send({
            success: true,
            message: `Coupon "${foundCoupon.couponCode}" applied successfully!`,
            coupon: {
              code: foundCoupon.couponCode,
              discountPercentage: foundCoupon.discountValue,
              discountAmount: discountAmount,
              newAmount: newAmount,
              originalAmount: amount,
            },
          });
        } catch (error) {
          console.error("Error validating coupon:", error);
          res.status(500).send({
            success: false,
            message: "Server error during coupon validation.",
          });
        }
      }
    );
    app.get("/allApartmentsData", async (req, res) => {
      const result = await apartmentsCollection.find().toArray();
      res.send(result);
    });

    //user --get all apartment info with some advanced filtering
    app.get("/allApartments", async (req, res) => {
      const page = parseInt(req.query.page) - 1 || 0;
      const limit = 6;
      const minRent = parseInt(req.query.min);
      const maxRent = parseInt(req.query.max);
      let queryConditions = [];

      const fieldToCheck = "currentTenantEmail";

      if (minRent !== undefined) {
        queryConditions.push({ Rent: { $gte: minRent } });
      }
      if (maxRent !== undefined) {
        queryConditions.push({ Rent: { $lte: maxRent } });
      }

      queryConditions.push({ [fieldToCheck]: { $exists: false } });

      let finalQuery = {};
      if (queryConditions.length > 0) {
        finalQuery = { $and: queryConditions };
      } else {
        finalQuery = {};
      }

      const skip = page * limit;
      const apartments = await apartmentsCollection
        .find(finalQuery)
        .skip(skip)
        .limit(limit)
        .toArray();
      const count = await apartmentsCollection.countDocuments(finalQuery);
      res.send({
        apartments: apartments,
        count: count,
      });
    });
    //admin --get all pending bookings
    app.get(
      "/pendingBookings",
      verifyFBToken,
      verifyAdmin,
      async (req, res) => {
        const result = await apartmentsCollection
          .find({ status: "pending" })
          .toArray();
        res.send(result);
      }
    );
    //admin --update agreement status
    app.patch(
      "/updateAgreementStatus",

      verifyFBToken,
      verifyAdmin,
      async (req, res) => {
        const userEmail = req.query.email;
        const { status, acceptedDate } = req.body;
        console.log(status, acceptedDate);
        try {
          if (status === "accepted") {
            console.log(userEmail);
            const query = { email: userEmail };
            const updateDoc = {
              $set: {
                role: "member",
                acceptedDate: acceptedDate,
              },
            };
            const updateStatus = {
              $set: {
                status: "accepted",
              },
            };
            const statusUpdate = await apartmentsCollection.updateOne(
              { currentTenantEmail: userEmail },
              updateStatus
            );
            const result = await usersCollection.updateOne(query, updateDoc);
            console.log(result);
            res.send(result);
          } else if (status === "rejected") {
            console.log(userEmail);
            const query = { email: userEmail };
            const updateDoc = {
              $set: {
                role: "user",
                rejectedDate: acceptedDate,
              },
            };
            const updateStatus = {
              $set: {
                status: "rejected",
              },
            };
            const statusUpdate = await apartmentsCollection.updateOne(
              { currentTenantEmail: userEmail },
              updateStatus
            );
            const result = await usersCollection.updateOne(query, updateDoc);
            console.log(result);
            res.send(result);
          }
        } catch (error) {
          console.error("Error updating agreement status:", error);
          res.status(500).send({
            message: "Internal server error updating agreement status.",
          });
        }
      }
    );
    //Fetch active apartment agreement for a specific user
    app.get(
      "/userApartmentAgreement",
      verifyFBToken,
      verifyMember,
      async (req, res) => {
        const userEmail = req.query.email;
        try {
          const agreement = await apartmentsCollection.findOne({
            currentTenantEmail: userEmail,
            status: "accepted",
          });
          if (agreement) {
            res.status(200).send(agreement);
          } else {
            res.status(404).send({
              message: "No active apartment agreement found for this user.",
            });
          }
        } catch (error) {
          console.error("Error fetching user agreement:", error);
          res
            .status(500)
            .send({ message: "Server error fetching user agreement." });
        }
      }
    );
    //all payments
    app.get("/allUsersPayments", async (req, res) => {
      const result = await paymentsCollection.find().toArray();
      console.log("ee");
      res.send(result);
    });
    //fetch specific user agreement
    app.get("/userAgreement", async (req, res) => {
      const userEmail = req.query.email;
      try {
        const agreement = await apartmentsCollection.findOne({
          currentTenantEmail: userEmail,
        });
        const latestPayment = await paymentsCollection
          .find(
            { userEmail: userEmail },
            {
              projection: { paymentStatus: 1, month: 1, _id: 0 },
            }
          )
          .toArray();
        const data = { ...agreement, latestPayment };
        if (agreement) {
          res.status(200).send(data);
        } else {
          res.status(200).send({});
        }
      } catch (error) {
        console.error("Error fetching user agreement:", error);
        res
          .status(500)
          .send({ message: "Server error fetching user agreement." });
      }
    });
    //get specific payment details from paymentCollection for stripe payment
    app.get(
      "/paymentDetails",
      verifyFBToken,
      verifyMember,
      async (req, res) => {
        const paymentId = req.query.paymentId;
        const result = await paymentsCollection.findOne({
          _id: new ObjectId(paymentId),
        });
        res.send(result);
      }
    );
    //add users to users collection
    app.post("/users", async (req, res) => {
      const email = req.body.email;

      const userExists = await usersCollection.findOne({ email: email });
      if (userExists) {
        return res
          .status(200)
          .send({ message: "user already exists", inserted: false });
      } else {
        const user = req.body;
        const result = await usersCollection.insertOne(user);
        res.send(result);
      }
    });
    //store payment history
    app.post(
      "/recordRentPayment",
      verifyFBToken,
      verifyMember,
      async (req, res) => {
        const paymentData = req.body;
        try {
          // check if already paid or not
          const existingPayment = await paymentsCollection.findOne({
            userEmail: paymentData.userEmail,
            apartmentId: new ObjectId(paymentData.apartmentId),
            month: paymentData.month,
            year: paymentData.year,
          });

          if (existingPayment) {
            return res.status(409).send({
              message:
                "Rent for this month has already been paid for this apartment by this user.",
            });
          }

          // Insert the new payment record
          const result = await paymentsCollection.insertOne({
            ...paymentData,
            apartmentId: new ObjectId(paymentData.apartmentId),
            paymentDate: new Date(paymentData.paymentDate),
            createdAt: new Date(),
          });
          res.status(201).send(result);
        } catch (error) {
          console.error("Error recording rent payment:", error);
          res.status(500).send({ message: "Failed to record rent payment." });
        }
      }
    );

    //get the number of apartments in db
    app.get("/apartmentCount", async (req, res) => {
      const count = await apartmentsCollection.estimatedDocumentCount();
      res.send({ count: count });
    });
    //add user data to the all apartment collection (token added)
    app.patch("/addUserData", verifyFBToken, async (req, res) => {
      if (req.decoded.email !== req.body.userEmail) {
        return res.status(403).send({ message: "Forbidden Access" });
      }
      const apartmentId = req.body.apartmentId;
      const userEmail = req.body.userEmail;
      const userName = req.body.userName;
      const status = req.body.status;
      console.log(apartmentId);
      try {
        const query = { _id: new ObjectId(apartmentId) };
        const updateDoc = {
          $set: {
            status: status,
            currentTenantName: userName,
            currentTenantEmail: userEmail,
            lastAgreedOn: new Date(),
          },
        };
        const alreadyAppliedUser = await apartmentsCollection.findOne({
          currentTenantEmail: userEmail,
        });

        console.log("exists", alreadyAppliedUser);
        if (alreadyAppliedUser === null) {
          const result = await apartmentsCollection.updateOne(query, updateDoc);
          console.log("Update operation result:", result);
          res.status(200).send(result);
        } else {
          res.status(200).send({
            message: "The current user have already applied for one apartment",
          });
        }
      } catch (error) {
        console.error("Error updating apartment with user data:", error);
        res.status(500).send({ message: "Internal server error." });
      }
    });
    //update payment status
    app.patch("/updatePaymentRecord", async (req, res) => {
      const paymentId = req.query.paymentId;
      const {
        transactionId,
        paymentDate,
        paymentStatus,
        discountAmount,
        paidAmount,
        couponCode,
      } = req.body;
      const updateDoc = {
        $set: {
          transactionId,
          paymentDate,
          paymentStatus,
          discountAmount,
          paidAmount,
          couponCode,
        },
      };
      const result = await paymentsCollection.updateOne(
        { _id: new ObjectId(paymentId) },
        updateDoc
      );
      res.send(result);
    });

    // Send a ping to confirm a successful connection
    await client.db("admin").command({ ping: 1 });
    console.log(
      "Pinged your deployment. You successfully connected to MongoDB!"
    );
  } finally {
  }
}
run().catch(console.dir);
app.get("/", (req, res) => {
  res.send("buildia server running ");
});
app.listen(port, () => {
  console.log(`buildia server listening on port ${port}`);
});
